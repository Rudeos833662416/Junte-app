import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ data: new Map<string, string>() }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.data.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { storage.data.set(key, value); }),
    removeItem: vi.fn(async (key: string) => { storage.data.delete(key); }),
  },
}));
vi.mock("../lib/supabase", () => ({ supabase: { auth: { onAuthStateChange: vi.fn() } } }));

import { clearStoryStore, getCachedStoryGroups, hydrateStoryStore, sanitizeGroupsForPersistence, setCachedStoryGroups, type GroupedStoryUser, type StoryItem } from "../lib/stories-store";

const future = new Date(Date.now() + 3_600_000).toISOString();
const past = new Date(Date.now() - 3_600_000).toISOString();
const story = (id: number, extra: Partial<StoryItem> = {}): StoryItem => ({
  id, user_id: "f", media_url: "https://x/y.jpg", media_type: "image", audio_url: null, audio_name: null, caption: null,
  visibility: "friends", created_at: past, expires_at: future, ...extra,
});
const group = (stories: StoryItem[]): GroupedStoryUser => ({ userId: "f", userName: "F", avatarUrl: null, isSelf: false, stories, latestCreatedAt: past });
const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

describe("stories-store aislado por usuario", () => {
  beforeEach(async () => { storage.data.clear(); await clearStoryStore(); });

  it("no persiste optimistas ni Estados vencidos", () => {
    const result = sanitizeGroupsForPersistence([group([story(1), story(-5, { isOptimistic: true }), story(2, { expires_at: past })])]);
    expect(result[0].stories.map((s) => s.id)).toEqual([1]);
  });

  it("cada usuario ve solo su snapshot y al cambiar de usuario se vacía la memoria", async () => {
    await hydrateStoryStore("userA");
    setCachedStoryGroups([group([story(1)])]);
    await wait();
    expect(storage.data.has("junta2:stories-store:v1:userA")).toBe(true);

    await hydrateStoryStore("userB");
    expect(getCachedStoryGroups()).toEqual([]);
    expect(storage.data.has("junta2:stories-store:v1:userB")).toBe(false);

    await hydrateStoryStore("userA");
    expect(getCachedStoryGroups()[0].stories[0].id).toBe(1);
  });

  it("un guardado pendiente del usuario anterior no pisa el snapshot del nuevo", async () => {
    await hydrateStoryStore("userA");
    setCachedStoryGroups([group([story(1)])]);
    storage.data.set("junta2:stories-store:v1:userB", JSON.stringify([group([story(9)])]));
    await hydrateStoryStore("userB");
    await wait();
    expect(JSON.parse(storage.data.get("junta2:stories-store:v1:userB")!)[0].stories[0].id).toBe(9);
  });

  it("clearStoryStore (cerrar sesión) vacía la memoria y borra el snapshot guardado", async () => {
    await hydrateStoryStore("userA");
    setCachedStoryGroups([group([story(1)])]);
    await wait();
    await clearStoryStore();
    expect(getCachedStoryGroups()).toEqual([]);
    expect(storage.data.has("junta2:stories-store:v1:userA")).toBe(false);
    setCachedStoryGroups([group([story(2)])]);
    await wait();
    expect(storage.data.size).toBe(0);
  });
});
