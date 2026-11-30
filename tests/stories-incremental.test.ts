import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stories = readFileSync("app/(tabs)/stories.tsx", "utf8");

describe("Historias: actualización incremental contract", () => {
  it("mantiene un conjunto de URLs ya precargadas durante la sesión", () => {
    expect(stories).toContain("prefetchedStoryMediaRef");
    expect(stories).toContain("MAX_PREFETCH_IMAGES");
  });

  it("descarta respuestas de cargas obsoletas", () => {
    expect(stories).toContain("storiesRequestIdRef");
    expect(stories).toContain("if (requestId !== storiesRequestIdRef.current) return");
  });

  it("no recarga Historias por cada revisión global", () => {
    expect(stories).not.toContain("if (revision > 0) void fetchStoriesRef.current()");
  });
});
