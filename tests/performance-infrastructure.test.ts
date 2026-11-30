import { describe, expect, it, vi } from "vitest";
import {
  mapSupabaseErrorToUserMessage,
  networkStateFromNetInfo,
  type NetworkState,
} from "../lib/network-state";
import {
  createDebouncedHandler,
  createRealtimeDeduper,
  createRealtimeTopic,
} from "../lib/realtime-manager";
import { SyncStore, mergeIncremental, type SyncStorage } from "../lib/sync-store";
import { MutationQueue, type MutationStorage } from "../lib/mutation-queue";

vi.mock("@react-native-community/netinfo", () => ({
  default: {
    fetch: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
    addEventListener: vi.fn(() => () => undefined),
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock("../lib/supabase", () => ({
  supabase: {
    channel: vi.fn(() => ({
      on: vi.fn(() => undefined),
      subscribe: vi.fn((callback: (status: string) => void) => callback("SUBSCRIBED")),
    })),
    removeChannel: vi.fn(async () => undefined),
  },
}));

function memoryStorage(): SyncStorage & MutationStorage {
  const data = new Map<string, string>();
  return {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => void data.set(key, value),
    removeItem: async (key) => void data.delete(key),
  };
}

describe("performance infrastructure", () => {
  it("normalizes network and Supabase errors into actionable Spanish messages", () => {
    expect(mapSupabaseErrorToUserMessage(new Error("Failed to fetch"))).toEqual({
      message: "No hay conexión. Revisa tu internet e inténtalo de nuevo.",
      retryable: true,
    });
    expect(mapSupabaseErrorToUserMessage({ status: 403, message: "new row violates row-level security policy" })).toEqual({
      message: "No tienes permiso para realizar esta acción.",
      retryable: false,
    });
    expect(mapSupabaseErrorToUserMessage({ status: 413, message: "Payload too large" })).toEqual({
      message: "El archivo es demasiado grande. Elige uno más pequeño.",
      retryable: false,
    });
    const state: NetworkState = networkStateFromNetInfo({ isConnected: false, isInternetReachable: false });
    expect(state).toBe("offline");
  });

  it("creates unique Realtime topics and deduplicates the same record version", () => {
    const first = createRealtimeTopic("badge-user-1");
    const second = createRealtimeTopic("badge-user-1");
    expect(first).not.toBe(second);
    expect(first.startsWith("badge-user-1:")).toBe(true);

    const received: string[] = [];
    const handler = createRealtimeDeduper<{ id: string; updated_at?: string }>((row) => received.push(row.id));
    handler({ id: "a", updated_at: "1" });
    handler({ id: "a", updated_at: "1" });
    handler({ id: "a", updated_at: "2" });
    expect(received).toEqual(["a", "a"]);
  });

  it("debounces bursts and supports cancellation", async () => {
    vi.useFakeTimers();
    const callback = vi.fn();
    const debounced = createDebouncedHandler(callback, 500);
    debounced("first");
    debounced("last");
    vi.advanceTimersByTime(499);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledWith("last");
    debounced("cancelled");
    debounced.cancel();
    vi.advanceTimersByTime(500);
    expect(callback).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("isolates SyncStore snapshots by user and merges only changed records", async () => {
    const storage = memoryStorage();
    const first = new SyncStore<{ id: string; value: number }>({ userId: "u1", entity: "friends", storage });
    await first.replace([{ id: "a", value: 1 }, { id: "b", value: 2 }], "cursor-1");
    const merged = mergeIncremental(first.getItems(), [{ id: "a", value: 3 }, { id: "c", value: 4 }], (item) => item.id, ["b"]);
    expect(merged).toEqual([{ id: "a", value: 3 }, { id: "c", value: 4 }]);

    const restored = new SyncStore<{ id: string; value: number }>({ userId: "u1", entity: "friends", storage });
    await restored.hydrate();
    expect(restored.getItems()).toEqual([{ id: "a", value: 1 }, { id: "b", value: 2 }]);
    expect(restored.getCursor()).toBe("cursor-1");

    const otherUser = new SyncStore<{ id: string; value: number }>({ userId: "u2", entity: "friends", storage });
    await otherUser.hydrate();
    expect(otherUser.getItems()).toEqual([]);
  });

  it("persists mutation status, client idempotency keys and retry/rollback", async () => {
    const storage = memoryStorage();
    const queue = new MutationQueue({ userId: "u1", entity: "chat", storage });
    const mutation = await queue.register("send_message", { body: "Hola" });
    expect(mutation.status).toBe("pending");
    expect(mutation.clientId).toMatch(/^mutation-/);

    await queue.markSynced(mutation.id);
    expect(queue.list()[0].status).toBe("synced");
    await queue.markFailed(mutation.id, "timeout");
    expect(queue.list()[0]).toMatchObject({ status: "failed", error: "timeout" });
    await queue.retry(mutation.id);
    expect(queue.list()[0]).toMatchObject({ status: "pending", error: null });
    await queue.rollback(mutation.id);
    expect(queue.list()).toEqual([]);
  });
});
