import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ files: new Map<string, number>(), status: 200, downloads: 0 }));

vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  makeDirectoryAsync: vi.fn(async () => undefined),
  downloadAsync: vi.fn(async (_url: string, to: string) => {
    state.downloads += 1;
    state.files.set(to, 10);
    return { uri: to, status: state.status, headers: {}, mimeType: null };
  }),
  getInfoAsync: vi.fn(async (uri: string) =>
    state.files.has(uri)
      ? { exists: true, uri, size: state.files.get(uri), isDirectory: false, modificationTime: Date.now() / 1000 }
      : { exists: false, uri, isDirectory: false },
  ),
  deleteAsync: vi.fn(async (uri: string) => {
    state.files.delete(uri);
  }),
  moveAsync: vi.fn(async ({ from, to }: { from: string; to: string }) => {
    state.files.set(to, state.files.get(from) ?? 0);
    state.files.delete(from);
  }),
  readDirectoryAsync: vi.fn(async (dir: string) =>
    [...state.files.keys()].filter((uri) => uri.startsWith(dir)).map((uri) => uri.slice(dir.length)),
  ),
}));

import { cachedFileIfValid, downloadIntoCache } from "../lib/media-cache";

const LOCAL = "file:///cache/video-cache/v_1.mp4";

describe("caché de medios con descarga atómica", () => {
  beforeEach(() => {
    state.files.clear();
    state.status = 200;
    state.downloads = 0;
  });

  it("publica el archivo solo cuando la descarga fue 2xx y no deja el .part", async () => {
    const result = await downloadIntoCache("https://example.com/a.mp4", LOCAL);
    expect(result).toBe(LOCAL);
    expect(state.files.has(LOCAL)).toBe(true);
    expect(state.files.has(`${LOCAL}.part`)).toBe(false);
    expect(await cachedFileIfValid(LOCAL)).toBe(LOCAL);
  });

  it("no reutiliza una respuesta de error: borra el parcial y devuelve null", async () => {
    state.status = 404;
    const result = await downloadIntoCache("https://example.com/missing.mp4", LOCAL);
    expect(result).toBeNull();
    expect(state.files.has(LOCAL)).toBe(false);
    expect(state.files.has(`${LOCAL}.part`)).toBe(false);
    expect(await cachedFileIfValid(LOCAL)).toBeNull();
  });

  it("deduplica descargas simultáneas del mismo archivo", async () => {
    const [first, second] = await Promise.all([
      downloadIntoCache("https://example.com/a.mp4", LOCAL),
      downloadIntoCache("https://example.com/a.mp4", LOCAL),
    ]);
    expect(first).toBe(LOCAL);
    expect(second).toBe(LOCAL);
    expect(state.downloads).toBe(1);
  });
});
