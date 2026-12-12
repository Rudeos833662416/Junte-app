import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) },
}));

import { DUPLICATE_ENQUEUE_WINDOW_MS, STORY_LIFETIME_MS, StoryUploadQueue, type StoryUploadJobInput } from "../lib/story-upload-queue";

function memoryStorage() {
  let value: string | null = null;
  return { getItem: async () => value, setItem: async (_key: string, next: string) => { value = next; } };
}

const textInput: StoryUploadJobInput = {
  userId: "u1", uri: "", mimeType: "text/plain", type: "text", caption: "", privacy: "friends",
  overlayText: "Hola", textBackgroundColor: "#FF6B00", textFontFamily: "System",
};
const imageInput: StoryUploadJobInput = { userId: "u1", uri: "file:///docs/story-staging/a.jpg", mimeType: "image/jpeg", type: "image", caption: "", privacy: "friends" };

describe("cola de Estados: sin conexión", () => {
  it("no intenta subir ni gasta intentos mientras no hay red y reanuda al volver", async () => {
    let offline = true;
    const executor = vi.fn(async () => undefined);
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor, isOffline: async () => offline });
    const job = await queue.enqueue(imageInput);
    await queue.waitForIdle();
    expect(executor).not.toHaveBeenCalled();
    expect(queue.getSnapshot()[job.id]).toMatchObject({ status: "queued" });
    expect(queue.getSnapshot()[job.id].attempts ?? 0).toBe(0);

    offline = false;
    queue.resume();
    await queue.waitForIdle();
    expect(executor).toHaveBeenCalledOnce();
    expect(queue.getSnapshot()[job.id].status).toBe("completed");
  });

  it("si la red cae durante el envío, vuelve a la cola sin contar el intento (sin bucle)", async () => {
    let offline = false;
    const executor = vi.fn(async () => { offline = true; throw new Error("Network request failed"); });
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor, isOffline: async () => offline });
    const job = await queue.enqueue(imageInput);
    await queue.waitForIdle();
    expect(executor).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot()[job.id]).toMatchObject({ status: "queued", attempts: 0, error: null });
  });

  it("un fallo no recuperable queda en failed y no se reencola solo", async () => {
    const queue = new StoryUploadQueue({
      storage: memoryStorage(),
      executor: async () => { throw Object.assign(new Error("new row violates row-level security policy"), { code: "42501" }); },
    });
    await queue.enqueue(imageInput);
    await queue.waitForIdle();
    expect(queue.list()[0]).toMatchObject({ status: "failed", retryable: false });
    expect(await queue.retryRetryable()).toBe(0);
  });

  it("los Estados de texto viajan por la cola sin archivo y se restauran al hidratar", async () => {
    const storage = memoryStorage();
    const executor = vi.fn(async () => undefined);
    const first = new StoryUploadQueue({ storage, executor: () => new Promise<void>(() => undefined) });
    const job = await first.enqueue(textInput);
    const restored = new StoryUploadQueue({ storage, executor });
    await restored.hydrate();
    await restored.waitForIdle();
    expect(executor).toHaveBeenCalledOnce();
    expect(restored.getSnapshot()[job.id]).toMatchObject({ type: "text", overlayText: "Hola", uri: "" });
  });

  it("un doble toque no crea dos envíos", async () => {
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor: () => new Promise<void>(() => undefined) });
    const a = await queue.enqueue(textInput);
    const b = await queue.enqueue(textInput);
    expect(b.id).toBe(a.id);
    expect(queue.list()).toHaveLength(1);
    expect(DUPLICATE_ENQUEUE_WINDOW_MS).toBeGreaterThan(0);
  });

  it("un envío más viejo de 24 h no se publica: falla sin reintento automático", async () => {
    let now = 1_000_000;
    const executor = vi.fn(async () => undefined);
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor, isOffline: async () => true, now: () => now });
    const job = await queue.enqueue(imageInput);
    await queue.waitForIdle();
    now += STORY_LIFETIME_MS + 1;
    queue.resume();
    await queue.waitForIdle();
    expect(executor).not.toHaveBeenCalled();
    expect(queue.getSnapshot()[job.id]).toMatchObject({ status: "failed", retryable: false });
    expect(await queue.retryRetryable()).toBe(0);
  });

  it("getProtectedUris expone los archivos de envíos vivos para la limpieza", async () => {
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor: () => new Promise<void>(() => undefined) });
    await queue.enqueue(imageInput);
    expect(queue.getProtectedUris()).toEqual([imageInput.uri]);
  });
});
