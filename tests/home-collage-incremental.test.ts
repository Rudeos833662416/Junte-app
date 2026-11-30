import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const collage = readFileSync("components/home-collage.tsx", "utf8");

describe("Home Collage: actualización incremental contract", () => {
  it("agrupa ráfagas Realtime de imágenes y configuración", () => {
    expect(collage).toContain("collageRefreshTimerRef");
    expect(collage).toContain("scheduleCollageRefresh");
  });

  it("descarta respuestas antiguas para que no reaparezcan imágenes eliminadas", () => {
    expect(collage).toContain("collageRequestIdRef");
    expect(collage).toContain("if (requestId !== collageRequestIdRef.current) return");
  });
});
