import { describe, expect, it } from "vitest";
import { MAX_AUTO_UPLOAD_ATTEMPTS, StoryUploadQueue, type StoryUploadJobInput } from "../lib/story-upload-queue";

const input: StoryUploadJobInput = { userId: "u1", uri: "file:///docs/story-staging/a.jpg", mimeType: "image/jpeg", type: "image", caption: "", privacy: "all_friends" };

function memoryStorage() {
  let value: string | null = null;
  return { getItem: async () => value, setItem: async (_key: string, next: string) => { value = next; } };
}

describe("cola de Estados: reintentos automáticos", () => {
  it("marca como reintentable un fallo de red y lo reenvía al volver", async () => {
    let calls = 0;
    const queue = new StoryUploadQueue({
      storage: memoryStorage(),
      executor: async () => { calls += 1; if (calls === 1) throw new Error("Network request failed"); },
    });
    const job = await queue.enqueue(input);
    await queue.waitForIdle();
    expect(queue.list()[0].status).toBe("failed");
    expect(queue.list()[0].retryable).toBe(true);
    expect(await queue.retryRetryable()).toBe(1);
    await queue.waitForIdle();
    expect(calls).toBe(2);
    expect(queue.list()[0]).toMatchObject({ id: job.id, status: "completed", retryable: false });
  });

  it("no reencola los fallos que exigen volver a elegir el archivo", async () => {
    const queue = new StoryUploadQueue({
      storage: memoryStorage(),
      executor: async () => { throw Object.assign(new Error("La foto o el vídeo ya no está disponible."), { retryable: false }); },
    });
    await queue.enqueue(input);
    await queue.waitForIdle();
    expect(queue.list()[0]).toMatchObject({ status: "failed", retryable: false });
    expect(await queue.retryRetryable()).toBe(0);
    expect(queue.list()[0].status).toBe("failed");
  });

  it("deja de reintentar solo tras el tope de intentos", async () => {
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor: async () => { throw new Error("Network request failed"); } });
    await queue.enqueue(input);
    await queue.waitForIdle();
    for (let i = 0; i < MAX_AUTO_UPLOAD_ATTEMPTS + 2; i += 1) {
      await queue.retryRetryable();
      await queue.waitForIdle();
    }
    expect(queue.list()[0].attempts).toBe(MAX_AUTO_UPLOAD_ATTEMPTS);
    expect(await queue.retryRetryable()).toBe(0);
  });

  it("remove descarta el envío fallido", async () => {
    const queue = new StoryUploadQueue({ storage: memoryStorage(), executor: async () => { throw new Error("x"); } });
    const job = await queue.enqueue(input);
    await queue.waitForIdle();
    await queue.remove(job.id);
    expect(queue.list()).toHaveLength(0);
  });
});
