import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const source = readFileSync(resolve(root, "app/(tabs)/stories.tsx"), "utf8");

describe("stories whatsapp phase1 contract", () => {
  it("ofrece cámara, galería y texto desde una hoja de creación", () => {
    expect(source).toContain("openCameraForStory");
    expect(source).toContain("chooseComposeOption");
    expect(source).toContain('label: "Galería"');
  });

  it("avanza al siguiente contacto sin ver y cierra al terminar la cola", () => {
    expect(source).toContain("firstUnseenIndex");
    expect(source).toContain("viewedStoryIds.has(story.id)");
    expect(source).toContain("if (!moveToGroup(1)) closeStoryViewer();");
  });

  it("lista vertical estilo WhatsApp y muestra la reacción de quien lo vio", () => {
    expect(source).toContain("renderSelfRow");
    expect(source).toContain("renderFriendRow");
    expect(source).toContain("viewerRow.emoji");
  });

  it("reproduce en orden cronológico y fija la cola de contactos al abrir", () => {
    expect(source).toContain("sortStoriesAscending");
    expect(source).toContain("queue: queue.includes(group.userId)");
  });
});
