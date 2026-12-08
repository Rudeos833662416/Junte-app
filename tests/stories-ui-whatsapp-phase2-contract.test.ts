import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(__dirname, "../app/(tabs)/stories.tsx"), "utf8");

describe("stories UI whatsapp phase2 (5 ajustes)", () => {
  it("rings support empty/failed/uploading and segmented unseen/seen", () => {
    expect(source).toContain("function SegmentedStoryRing");
    expect(source).toContain("empty?: boolean");
    expect(source).toContain("failed?: boolean");
    expect(source).toContain("uploading?: boolean");
    expect(source).toContain("viewedStoryIds.has(story.id)");
  });

  it("splits Recientes and Vistos without heavy failure banners", () => {
    expect(source).toContain(">Recientes<");
    expect(source).toContain(">Vistos<");
    expect(source).not.toContain("No se pudo publicar este Estado");
    expect(source).toContain("No se pudo publicar");
  });

  it("compose menu is camera / gallery / text", () => {
    expect(source).toContain("openStoryComposeMenu");
    expect(source).toContain('{ text: "Cámara"');
    expect(source).toContain('{ text: "Galería"');
    expect(source).toContain('{ text: "Texto"');
  });

  it("viewer keeps progress chrome and reply row", () => {
    expect(source).toContain("!isChromeHidden");
    expect(source).toContain("Responder");
  });
});
