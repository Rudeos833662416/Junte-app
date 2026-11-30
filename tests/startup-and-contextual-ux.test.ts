import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layout = readFileSync("app/_layout.tsx", "utf8");
const friends = readFileSync("app/(tabs)/friends.tsx", "utf8");
const stories = readFileSync("app/(tabs)/stories.tsx", "utf8");

describe("arranque y estados contextuales", () => {
  it("mantiene el splash hasta resolver sesión y tiene fallback de seguridad", () => {
    expect(layout).toContain("preventAutoHideAsync");
    expect(layout).toContain("if (Platform.OS !== \"web\") return null;");
    expect(layout).toContain("const fallback = setTimeout");
    expect(layout).toContain("hideAsync");
  });

  it("usa encabezado contextual y skeleton antes del estado vacío de Amigos", () => {
    expect(friends).toContain("const sectionHeading");
    expect(friends).toContain("Cargando tus conexiones");
    expect(friends).toContain('accessibilityLabel="Cargando amigos"');
    expect(friends).toContain("{sectionHeading}");
    expect(friends).toContain("{sectionSubtitle}");
  });

  it("bloquea subidas concurrentes y no expone errores crudos al publicar Estados", () => {
    expect(stories).toContain("!videoEditor || isUploading");
    expect(stories).toContain("No se pudo publicar el Estado. Inténtalo nuevamente.");
    expect(stories).not.toContain('err instanceof Error ? err.message : "Inténtalo de nuevo."');
  });
});
