import { describe, expect, it } from "vitest";
import { StoryDeleteQueue } from "../lib/story-delete-queue";

type Store = { values: Map<string, string>; getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
function store(): Store {
  const values = new Map<string, string>();
  return { values, async getItem(key) { return values.get(key) ?? null; }, async setItem(key, value) { values.set(key, value); } };
}

describe("story delete queue", () => {
  it("persists offline deletes and flushes them later", async () => {
    const storage = store();
    let online = false;
    const queue = new StoryDeleteQueue(storage, async () => online ? null : { message: "network" });
    await queue.add("user-1", 12);
    expect(queue.pending("user-1")).toEqual(new Set([12]));
    expect((await queue.flush("user-1")).deleted).toEqual([]);
    online = true;
    expect((await queue.flush("user-1")).deleted).toEqual([12]);
    expect(queue.pending("user-1")).toEqual(new Set());
  });

  it("removes a rejected delete so the caller can restore the story", async () => {
    const queue = new StoryDeleteQueue(store(), async () => ({ code: "42501", message: "denied" }));
    await queue.add("user-1", 18);
    expect((await queue.flush("user-1")).rejected).toEqual([18]);
    expect(queue.pending("user-1")).toEqual(new Set());
  });
});
