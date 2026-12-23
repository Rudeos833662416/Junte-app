import { describe, expect, it, vi } from "vitest";

import { StoryDeleteQueue } from "../lib/story-delete-queue";
import { publishingLabel, reconcileOptimisticStories, storyKey, storyMediaUri } from "../lib/story-publishing";
import { StoryUploadQueue } from "../lib/story-upload-queue";
import { StoryViewQueue, type StoryViewError } from "../lib/story-view-queue";
import type { StoryItem } from "../lib/stories-store";

vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));

const NOW = Date.parse("2026-12-23T10:00:00.000Z");
const story = (id: number, extra: Partial<StoryItem> = {}): StoryItem => ({
  id, user_id: "me", media_url: id < 0 ? `file:///${-id}.jpg` : `https://cdn/${id}.jpg`, media_type: "image", audio_url: null, audio_name: null, caption: null, visibility: "friends",
  created_at: new Date(NOW).toISOString(), expires_at: new Date(NOW + 86_400_000).toISOString(), ...extra,
});
const store = () => {
  const values = new Map<string, string>();
  return { values, getItem: async (key: string) => values.get(key) ?? null, setItem: async (key: string, value: string) => void values.set(key, value) };
};
const reconcile = (local: StoryItem[], real: StoryItem[], jobs: Record<number, string>, live: string[] = [], now = NOW) =>
  reconcileOptimisticStories(local, real, (id) => jobs[id], (id) => live.includes(id), now, 15 * 60_000);

describe("paso de la copia local a la remota", () => {
  it("empareja por client_id y conserva clave y archivo", () => {
    const { remaining, matched } = reconcile([story(-1), story(-2)], [story(20, { client_id: "job-2" }), story(10, { client_id: "job-1" })], { [-1]: "job-1", [-2]: "job-2" });
    expect(remaining).toEqual([]);
    expect(storyKey(story(10), matched)).toBe(-1);
    expect(storyKey(story(20), matched)).toBe(-2);
    expect(storyMediaUri(story(10), matched)).toBe("file:///1.jpg");
    expect(storyMediaUri(story(99), matched)).toBe("https://cdn/99.jpg");
  });

  it("no confunde un envío en curso con otro Estado parecido", () => {
    expect(reconcile([story(-1)], [story(10, { client_id: "otro" })], { [-1]: "job-1" }, ["job-1"]).remaining).toHaveLength(1);
    expect(reconcile([story(-1)], [story(10, { client_id: "otro" })], { [-1]: "job-1" }).remaining).toHaveLength(1);
  });

  it("un envío fallido o en curso no caduca; uno sin envío sí", () => {
    const later = NOW + 60 * 60_000;
    expect(reconcile([story(-1)], [], { [-1]: "job-1" }, ["job-1"], later).remaining).toHaveLength(1);
    expect(reconcile([story(-1)], [], {}, [], later).remaining).toHaveLength(0);
  });

  it("informa del progreso", () => {
    expect(publishingLabel(undefined)).toBe("Subiendo…");
    expect(publishingLabel({ status: "uploading", progress: 0.456 })).toBe("Subiendo… 46%");
    expect(publishingLabel({ status: "failed", progress: 0 })).toBe("No se pudo publicar");
  });
});

describe("descartar mientras se sube", () => {
  it("retira del servidor lo que llegó a publicarse", async () => {
    let finish: () => void = () => undefined;
    const removed: string[] = [];
    const queue = new StoryUploadQueue({ storage: store(), executor: () => new Promise<void>((resolve) => { finish = resolve; }), onDiscardedAfterUpload: async (job) => void removed.push(job.id) });
    const job = await queue.enqueue({ userId: "me", uri: "", mimeType: "text/plain", type: "text", caption: "", privacy: "friends" });
    await vi.waitFor(() => expect(queue.getSnapshot()[job.id].status).toBe("uploading"));
    await queue.remove(job.id);
    finish();
    await vi.waitFor(() => expect(removed).toEqual([job.id]));
  });
});

describe("borrado de Estados", () => {
  it("espera al envío en curso y mantiene oculto lo ya borrado", async () => {
    const releases: (() => void)[] = [];
    const queue = new StoryDeleteQueue(store(), () => new Promise((resolve) => releases.push(() => resolve(null))));
    await queue.add("me", 1);
    const first = queue.flush("me");
    await queue.add("me", 2);
    const second = queue.flush("me");
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    releases[0]();
    expect((await first).deleted).toEqual([1]);
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1]();
    expect((await second).deleted).toEqual([2]);
    expect(queue.pending("me")).toEqual(new Set());
    expect(queue.hidden("me")).toEqual(new Set([1, 2]));
  });
});

describe("registro de vistas", () => {
  const setup = (responses: StoryViewError[], now = () => NOW, storage = store()) => {
    const calls: number[] = [];
    const queue = new StoryViewQueue(storage, async (_user, id) => { calls.push(id); return responses.length ? responses.shift()! : null; }, now);
    return { queue, calls, storage };
  };

  it("guarda la vista sin red y la envía después, también tras reiniciar", async () => {
    const { queue, storage } = setup([{ code: null, message: "network" }]);
    await queue.record("me", 5);
    expect(queue.pending("me")).toEqual([5]);
    const restarted = setup([], () => NOW, storage);
    await restarted.queue.flush("me");
    expect(restarted.calls).toEqual([5]);
    expect(restarted.queue.pending("me")).toEqual([]);
  });

  it("23505 cuenta como registrada y no se repite", async () => {
    const { queue, calls } = setup([{ code: "23505" }]);
    await queue.record("me", 5);
    await queue.record("me", 5);
    expect(calls).toEqual([5]);
  });

  it("un rechazo se reintenta, con tope, y no bloquea a las demás", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { queue, calls } = setup([{ code: "42501" }]);
    await queue.record("me", 5);
    await queue.record("me", 6);
    expect(calls).toEqual([5, 5, 6]);
    const denied = setup(Array.from({ length: 10 }, () => ({ code: "42501" })));
    for (let i = 0; i < 8; i += 1) await denied.queue.record("me", 7).then(() => denied.queue.flush("me"));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("ignora ids temporales y vistas de Estados vencidos", async () => {
    let time = NOW;
    const { queue, calls } = setup([{ code: null, message: "network" }], () => time);
    await queue.record("me", -3);
    expect(calls).toEqual([]);
    await queue.record("me", 5);
    time += 25 * 60 * 60_000;
    await queue.flush("me");
    expect(calls).toEqual([5]);
    expect(queue.pending("me")).toEqual([]);
  });
});
