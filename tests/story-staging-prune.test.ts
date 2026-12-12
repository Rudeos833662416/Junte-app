import { describe, expect, it } from "vitest";
import { createStoryMediaStaging } from "../lib/story-media-staging";
import type { StagingFileInfo, StagingFs } from "../lib/story-media-staging";

const DAY = 24 * 60 * 60 * 1000;
function fakeFs(files: Record<string, { size: number; mtimeSec?: number | null }>) {
  const map = new Map(Object.entries(files));
  const fs: StagingFs = {
    documentDirectory: "file:///docs/",
    async getInfoAsync(uri): Promise<StagingFileInfo> {
      const f = map.get(uri);
      if (!f) return { exists: false };
      return { exists: true, size: f.size, isDirectory: false, modificationTime: f.mtimeSec === null ? undefined : f.mtimeSec };
    },
    async makeDirectoryAsync() {},
    async copyAsync() {},
    async deleteAsync(uri) { map.delete(uri); },
    async readDirectoryAsync(uri) { return [...map.keys()].filter((k) => k.startsWith(uri)).map((k) => k.slice(uri.length)); },
  };
  return { fs, map };
}

describe("pruneStoryStaging", () => {
  const NOW = 10 * 24 * 60 * 60 * 1000;

  it("solo borra archivos con más de 7 días y respeta exactamente las rutas de keep", async () => {
    const { fs, map } = fakeFs({
      "file:///docs/story-staging/old.jpg": { size: 1, mtimeSec: (NOW - 8 * DAY) / 1000 },
      "file:///docs/story-staging/queued.jpg": { size: 1, mtimeSec: (NOW - 9 * DAY) / 1000 },
      "file:///docs/story-staging/six-days.jpg": { size: 1, mtimeSec: (NOW - 6 * DAY) / 1000 },
    });
    const staging = createStoryMediaStaging(fs, { now: () => NOW });
    const removed = await staging.prune({ keep: ["file:///docs/story-staging/queued.jpg"] });
    expect(removed).toBe(1);
    expect([...map.keys()].sort()).toEqual(["file:///docs/story-staging/queued.jpg", "file:///docs/story-staging/six-days.jpg"]);
  });

  it("no confunde rutas parecidas ni borra un archivo cuya antigüedad se desconoce", async () => {
    const { fs, map } = fakeFs({
      "file:///docs/story-staging/a.jpg": { size: 1, mtimeSec: 1 },
      "file:///docs/story-staging/a.jpg.bak": { size: 1, mtimeSec: 1 },
      "file:///docs/story-staging/unknown.jpg": { size: 1, mtimeSec: null },
    });
    const staging = createStoryMediaStaging(fs, { now: () => NOW });
    await staging.prune({ keep: ["file:///docs/story-staging/a.jpg"] });
    expect(map.has("file:///docs/story-staging/a.jpg")).toBe(true);
    expect(map.has("file:///docs/story-staging/a.jpg.bak")).toBe(false);
    expect(map.has("file:///docs/story-staging/unknown.jpg")).toBe(true);
  });

  it("compara rutas codificadas igual que las decodificadas", async () => {
    const { fs, map } = fakeFs({ "file:///docs/story-staging/mi foto.jpg": { size: 1, mtimeSec: 1 } });
    const staging = createStoryMediaStaging(fs, { now: () => NOW });
    await staging.prune({ keep: ["file:///docs/story-staging/mi%20foto.jpg"] });
    expect(map.size).toBe(1);
  });
});
