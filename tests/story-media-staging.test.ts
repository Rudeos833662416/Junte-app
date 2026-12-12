import { describe, expect, it } from "vitest";
import { createStoryMediaStaging, normalizeStoryMediaError, StoryMediaError } from "../lib/story-media-staging";
import type { StagingFileInfo, StagingFs } from "../lib/story-media-staging";

function fakeFs(initial: Record<string, { size: number; mtime?: number }> = {}) {
  const files = new Map(Object.entries(initial));
  const fs: StagingFs & { files: typeof files; failCopy?: boolean; truncateCopy?: boolean } = {
    files,
    documentDirectory: "file:///docs/",
    async getInfoAsync(uri): Promise<StagingFileInfo> {
      const file = files.get(uri);
      return file ? { exists: true, size: file.size, isDirectory: false, modificationTime: file.mtime ?? 1_000_000 } : { exists: false };
    },
    async makeDirectoryAsync() {},
    async copyAsync({ from, to }) {
      if (fs.failCopy) throw new Error("ENOENT: no such file or directory");
      const source = files.get(from);
      if (!source) throw new Error("Loading bitmap failed");
      files.set(to, { size: fs.truncateCopy ? Math.floor(source.size / 2) : source.size, mtime: 2_000_000 });
    },
    async deleteAsync(uri) { files.delete(uri); },
    async readDirectoryAsync(uri) { return [...files.keys()].filter((key) => key.startsWith(uri)).map((key) => key.slice(uri.length)); },
  };
  return fs;
}

const SOURCE = "file:///cache/ImagePicker/abc.jpeg";

describe("copia de los Estados a un directorio controlado", () => {
  it("copia el archivo a documentDirectory y valida tamaño", async () => {
    const fs = fakeFs({ [SOURCE]: { size: 500 } });
    const staging = createStoryMediaStaging(fs, { makeId: () => "job1" });
    const result = await staging.stage(SOURCE, "image");
    expect(result.uri).toBe("file:///docs/story-staging/job1.jpeg");
    expect(result.staged).toBe(true);
    expect(fs.files.get(result.uri)?.size).toBe(500);
    expect(staging.isStaged(result.uri)).toBe(true);
  });

  it("si el origen desapareció falla con un mensaje claro, sin intentar decodificar", async () => {
    const staging = createStoryMediaStaging(fakeFs());
    await expect(staging.stage(SOURCE, "image")).rejects.toMatchObject({ name: "StoryMediaError", code: "source_missing", retryable: false });
    await expect(staging.stage(SOURCE, "image")).rejects.toThrow("Vuelve a elegirlo");
  });

  it("rechaza archivos vacíos, demasiado pesados y copias truncadas", async () => {
    const empty = createStoryMediaStaging(fakeFs({ [SOURCE]: { size: 0 } }));
    await expect(empty.stage(SOURCE, "image")).rejects.toMatchObject({ code: "unreadable" });

    const big = createStoryMediaStaging(fakeFs({ [SOURCE]: { size: 200 } }));
    await expect(big.stage(SOURCE, "video", { maxBytes: 100 })).rejects.toMatchObject({ code: "too_large" });

    const fs = fakeFs({ [SOURCE]: { size: 400 } });
    fs.truncateCopy = true;
    const truncated = createStoryMediaStaging(fs, { makeId: () => "x" });
    await expect(truncated.stage(SOURCE, "image")).rejects.toMatchObject({ code: "copy_failed" });
    expect([...fs.files.keys()].some((key) => key.includes("story-staging"))).toBe(false);
  });

  it("un archivo content:// no se sondea: se confía en la copia", async () => {
    const fs = fakeFs();
    fs.copyAsync = async ({ to }) => { fs.files.set(to, { size: 10, mtime: 2_000_000 }); };
    const staging = createStoryMediaStaging(fs, { makeId: () => "c" });
    const result = await staging.stage("content://media/external/video/42", "video");
    expect(result.uri).toBe("file:///docs/story-staging/c.mp4");
  });

  it("no vuelve a copiar un archivo que ya está en el directorio controlado", async () => {
    const fs = fakeFs({ "file:///docs/story-staging/a.jpg": { size: 9 } });
    const staging = createStoryMediaStaging(fs);
    const result = await staging.stage("file:///docs/story-staging/a.jpg", "image");
    expect(result).toEqual({ uri: "file:///docs/story-staging/a.jpg", size: 9, staged: true });
  });

  it("assertReadable detecta archivos ausentes (el caso del reintento tardío)", async () => {
    const staging = createStoryMediaStaging(fakeFs({ "file:///docs/story-staging/ok.jpg": { size: 5 } }));
    await expect(staging.assertReadable("file:///docs/story-staging/ok.jpg")).resolves.toBeUndefined();
    await expect(staging.assertReadable("file:///cache/ImagePicker/gone.jpg")).rejects.toMatchObject({ code: "source_missing" });
  });

  it("solo borra copias propias y poda por antigüedad respetando las pendientes", async () => {
    const fs = fakeFs({
      "file:///docs/story-staging/old.jpg": { size: 1, mtime: 1 },
      "file:///docs/story-staging/pending.jpg": { size: 1, mtime: 1 },
      "file:///docs/story-staging/fresh.jpg": { size: 1, mtime: Date.now() / 1000 },
      "file:///docs/other/keep.jpg": { size: 1, mtime: 1 },
    });
    const staging = createStoryMediaStaging(fs);
    await staging.removeStaged("file:///docs/other/keep.jpg");
    expect(fs.files.has("file:///docs/other/keep.jpg")).toBe(true);
    const removed = await staging.prune({ keep: ["file:///docs/story-staging/pending.jpg"] });
    expect(removed).toBe(1);
    expect(fs.files.has("file:///docs/story-staging/old.jpg")).toBe(false);
    expect(fs.files.has("file:///docs/story-staging/pending.jpg")).toBe(true);
    expect(fs.files.has("file:///docs/story-staging/fresh.jpg")).toBe(true);
  });

  it("traduce el error nativo «Loading bitmap failed» a un mensaje claro", () => {
    const error = normalizeStoryMediaError(new Error("Could not load the image: file:///cache/ImagePicker/x.jpeg. Loading bitmap failed"));
    expect(error).toBeInstanceOf(StoryMediaError);
    expect((error as StoryMediaError).code).toBe("source_missing");
    const other = new Error("otra cosa");
    expect(normalizeStoryMediaError(other)).toBe(other);
  });
});
