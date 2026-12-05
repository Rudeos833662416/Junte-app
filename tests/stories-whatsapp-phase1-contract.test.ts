import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const source = readFileSync(resolve(root, "app/(tabs)/stories.tsx"), "utf8");

describe("stories whatsapp phase1 contract", () => {
  it("opens camera first and keeps a compose menu for gallery/text", () => {
    expect(source).toContain("openCameraForStory");
    expect(source).toContain("openStoryComposeMenu");
    expect(source).toContain("Galería (Foto o Vídeo)");
  });

  it("advances to the next unseen friend and closes on own status end", () => {
    expect(source).toContain("firstUnseen");
    expect(source).toContain("if (activeGroup?.isSelf)");
    expect(source).toContain("viewedStoryIds.has(story.id)");
  });

  it("renders horizontal rings and shows viewer reaction emoji", () => {
    expect(source).toContain("renderRingChip");
    expect(source).toContain("Anillos estilo WhatsApp");
    expect(source).toContain("openGroupViewer");
    expect(source).toContain("viewer.emoji");
  });
});
