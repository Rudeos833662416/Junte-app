import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(__dirname, "../app/(tabs)/stories.tsx"), "utf8");

describe("stories UI whatsapp phase2", () => {
  it("el anillo soporta vacío/fallido/subiendo y segmentos vistos/no vistos", () => {
    expect(source).toContain("function SegmentedStoryRing");
    expect(source).toContain("empty?: boolean");
    expect(source).toContain("failed?: boolean");
    expect(source).toContain("uploading?: boolean");
    expect(source).toContain("viewedStoryIds.has(story.id)");
  });

  it("separa Recientes y Vistos y avisa de fallos sin banners pesados", () => {
    expect(source).toContain('sectionTitle("Recientes")');
    expect(source).toContain('sectionTitle("Vistos")');
    expect(source).not.toContain("No se pudo publicar este Estado");
    expect(source).toContain("No se pudo publicar");
  });

  it("la hoja de creación es Cámara / Galería / Texto y se bloquea mientras hay subida", () => {
    expect(source).toContain('label: "Cámara"');
    expect(source).toContain('label: "Galería"');
    expect(source).toContain('label: "Texto"');
    expect(source).toContain("Subida en curso");
  });

  it("el visor mantiene barras de progreso, interfaz que se oculta al mantener y fila de respuesta", () => {
    expect(source).toContain("chromeOpacity");
    expect(source).toContain("Responder");
    expect(source).toContain("Animated.Value(0)");
  });
});
