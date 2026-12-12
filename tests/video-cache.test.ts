import { beforeEach, describe, expect, it, vi } from "vitest";

const cache = vi.hoisted(() => ({
  ensureCacheDir: vi.fn(async () => "file:///cache/video-cache/"),
  cachedFileIfValid: vi.fn(async () => null as string | null),
  downloadIntoCache: vi.fn(async () => null as string | null),
}));
vi.mock("../lib/media-cache", () => cache);

import { MAX_VIDEO_CACHE_FILE_BYTES, isRemoteVideoUrl, resolveCachedVideoUri } from "../lib/video-cache";

describe("resolveCachedVideoUri", () => {
  beforeEach(() => { vi.clearAllMocks(); cache.cachedFileIfValid.mockResolvedValue(null); });

  it.each(["file:///docs/story-staging/a.mp4", "content://media/external/video/42", "ph://ABC-123", "/data/user/0/app/files/a.mp4"])(
    "devuelve %s tal cual y no descarga",
    async (uri) => {
      expect(await resolveCachedVideoUri(uri)).toBe(uri);
      expect(cache.downloadIntoCache).not.toHaveBeenCalled();
      expect(cache.ensureCacheDir).not.toHaveBeenCalled();
    },
  );

  it("para una URL remota sin caché devuelve la remota y descarga en segundo plano con tope de tamaño", async () => {
    const url = "https://x.supabase.co/storage/v1/object/public/stories/u/a.mp4?token=1";
    expect(await resolveCachedVideoUri(url)).toBe(url);
    expect(cache.downloadIntoCache).toHaveBeenCalledWith(url, expect.stringContaining("video-cache/v_"), { maxBytes: MAX_VIDEO_CACHE_FILE_BYTES });
  });

  it("si ya está en caché devuelve la ruta local sin volver a descargar", async () => {
    cache.cachedFileIfValid.mockResolvedValue("file:///cache/video-cache/v_1.mp4");
    expect(await resolveCachedVideoUri("https://x/a.mp4")).toBe("file:///cache/video-cache/v_1.mp4");
    expect(cache.downloadIntoCache).not.toHaveBeenCalled();
  });

  it("solo http(s) cuenta como remota", () => {
    expect(isRemoteVideoUrl("https://a/b.mp4")).toBe(true);
    expect(isRemoteVideoUrl("file:///a.mp4")).toBe(false);
  });
});
