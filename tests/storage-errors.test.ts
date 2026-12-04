import { describe, expect, it } from "vitest";
import {
  describeStorageRejection,
  isRetryableStoryUploadError,
  isStorageClientDuplicate,
  isStorageDuplicate,
  retryTransient,
  StorageUploadError,
} from "../lib/storage-errors";

const DUPLICATE_BODY = '{"statusCode":"409","error":"Duplicate","message":"The resource already exists"}';

describe("duplicados de Supabase Storage (idempotencia)", () => {
  it("reconoce el HTTP 400 con statusCode 409 que devuelve Storage", () => {
    expect(isStorageDuplicate(400, DUPLICATE_BODY)).toBe(true);
  });

  it("reconoce el 409 directo, el error Duplicate y el texto plano", () => {
    expect(isStorageDuplicate(409, "")).toBe(true);
    expect(isStorageDuplicate(400, '{"error":"Duplicate"}')).toBe(true);
    expect(isStorageDuplicate(400, "The resource already exists")).toBe(true);
  });

  it("no confunde otros rechazos con un duplicado", () => {
    expect(isStorageDuplicate(400, '{"statusCode":"400","error":"Bad Request","message":"invalid mime type"}')).toBe(false);
    expect(isStorageDuplicate(403, '{"message":"new row violates row-level security policy"}')).toBe(false);
    expect(isStorageDuplicate(500, "")).toBe(false);
  });

  it("reconoce el error de supabase-js en web", () => {
    expect(isStorageClientDuplicate({ statusCode: "409", message: "The resource already exists" })).toBe(true);
    expect(isStorageClientDuplicate({ status: 409 })).toBe(true);
    expect(isStorageClientDuplicate({ status: 400, message: "bucket not found" })).toBe(false);
    expect(isStorageClientDuplicate(null)).toBe(false);
  });
});

describe("mensajes y reintentos", () => {
  it("mantiene el formato histórico del mensaje y añade casos claros", () => {
    expect(describeStorageRejection(400, '{"message":"boom"}')).toBe("Storage rechazó el archivo (400): boom");
    expect(describeStorageRejection(403, "")).toContain("permiso");
    expect(describeStorageRejection(413, "")).toContain("demasiado pesado");
  });

  it("clasifica qué errores se reintentan solos", () => {
    expect(isRetryableStoryUploadError(new Error("Network request failed"))).toBe(true);
    expect(isRetryableStoryUploadError(new Error("Storage rechazó el archivo (503)"))).toBe(true);
    expect(isRetryableStoryUploadError(new Error("Storage rechazó el archivo (400): invalid"))).toBe(false);
    expect(isRetryableStoryUploadError(new Error("Tu sesión cambió. Reintenta este estado."))).toBe(false);
    expect(isRetryableStoryUploadError(new StorageUploadError("La subida tardó demasiado.", 408))).toBe(true);
    expect(isRetryableStoryUploadError(Object.assign(new Error("x"), { retryable: false }))).toBe(false);
  });

  it("retryTransient reintenta fallos de red y se detiene en los permanentes", async () => {
    let calls = 0;
    const slept: number[] = [];
    const result = await retryTransient(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error("Network request failed");
        return "ok";
      },
      { delaysMs: [10, 20, 30], sleep: async (ms) => { slept.push(ms); } },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(slept).toEqual([10, 20]);

    let permanentCalls = 0;
    await expect(
      retryTransient(async () => { permanentCalls += 1; throw new Error("Tu sesión cambió"); }, { sleep: async () => undefined }),
    ).rejects.toThrow("sesión");
    expect(permanentCalls).toBe(1);
  });
});
