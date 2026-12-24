import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, value: string) => void disk.set(key, value),
    removeItem: async (key: string) => void disk.delete(key),
  },
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));

const image = { userId: "me", uri: "file:///docs/story-staging/a.jpg", mimeType: "image/jpeg", type: "image" as const, caption: "hola", privacy: "friends" as const };

describe("cerrar y abrir la app sin internet", () => {
  beforeEach(() => {
    disk.clear();
    vi.resetModules();
  });

  it("la foto de perfil sigue disponible tras reiniciar y se borra al cerrar sesión", async () => {
    const before = await import("../lib/own-profile-cache");
    await before.saveOwnProfile("me", { avatarUrl: "https://cdn/yo.jpg", name: "Ana" });
    await before.saveOwnProfile("me", { bio: "hola" });

    vi.resetModules();
    const after = await import("../lib/own-profile-cache");
    expect(after.peekOwnProfile("me")).toBeNull();
    expect(await after.loadOwnProfile("me")).toEqual({ avatarUrl: "https://cdn/yo.jpg", name: "Ana", bio: "hola" });
    await after.clearOwnProfiles();
    expect(await after.loadOwnProfile("me")).toBeNull();
  });

  it("la sesión caducada sigue guardada bajo la clave por defecto de supabase-js", async () => {
    const key = "sb-cymhbwgxmezrwofkbdqz-auth-token";
    const { readStoredSession, supabase } = await import("../lib/supabase");
    expect((supabase.auth as unknown as { storageKey: string }).storageKey).toBe(key);
    expect(await readStoredSession()).toBeNull();
    disk.set(key, JSON.stringify({ refresh_token: "r", expires_at: 1, user: { id: "me" } }));
    expect((await readStoredSession())?.user.id).toBe("me");
    disk.set(key, "{roto");
    expect(await readStoredSession()).toBeNull();
    await supabase.auth.stopAutoRefresh();
  });

  it("un Estado cortado a mitad de subida reaparece pendiente y se retoma al volver internet", async () => {
    const { StoryUploadQueue } = await import("../lib/story-upload-queue");
    const { publishingLabel } = await import("../lib/story-publishing");
    const first = new StoryUploadQueue({ executor: () => new Promise<void>(() => undefined) });
    const job = await first.enqueue(image);
    await vi.waitFor(() => expect(first.list()[0].status).toBe("uploading"));

    let offline = true;
    const sent: string[] = [];
    const second = new StoryUploadQueue({ isOffline: async () => offline, executor: async (next) => void sent.push(next.id) });
    await second.hydrate();
    await second.waitForIdle();
    expect(second.list()[0]).toMatchObject({ id: job.id, uri: image.uri, status: "queued" });
    expect(publishingLabel(second.list()[0])).toBe("Pendiente · esperando internet");
    expect(sent).toEqual([]);

    offline = false;
    second.resume();
    await second.waitForIdle();
    expect(sent).toEqual([job.id]);
  });

  it("con mala señal queda pendiente y recupera sus intentos al volver la conexión", async () => {
    const { MAX_AUTO_UPLOAD_ATTEMPTS, StoryUploadQueue } = await import("../lib/story-upload-queue");
    const { isWaitingForNetwork } = await import("../lib/story-publishing");
    const queue = new StoryUploadQueue({ executor: async () => { throw new Error("Network request failed"); } });
    await queue.enqueue(image);
    await queue.waitForIdle();
    expect(isWaitingForNetwork(queue.list()[0])).toBe(true);
    for (let i = 0; i < MAX_AUTO_UPLOAD_ATTEMPTS; i += 1) { await queue.retryRetryable(); await queue.waitForIdle(); }
    expect(isWaitingForNetwork(queue.list()[0])).toBe(false);
    expect(await queue.retryRetryable({ connectionRecovered: true })).toBe(1);
    await queue.waitForIdle();
    expect(queue.list()[0].attempts).toBe(1);
  });
});
