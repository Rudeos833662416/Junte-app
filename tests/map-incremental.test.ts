import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const map = readFileSync("components/social-map-screen.tsx", "utf8");

describe("Mapa: Realtime incremental contract", () => {
  it("descarta respuestas de venues obsoletas después de mover el mapa", () => {
    expect(map).toContain("venueRequestIdRef");
    expect(map).toContain("if (requestId !== venueRequestIdRef.current) return false");
  });

  it("agrupa los cambios de check-ins antes de consultar actividad y estado propio", () => {
    expect(map).toContain("checkinRefreshTimerRef");
    expect(map).toContain("scheduleCheckinRefresh");
  });

  it("no reinicia el watcher GPS por cada revisión global", () => {
    expect(map).toContain("}, [startTracking]);");
  });
});
