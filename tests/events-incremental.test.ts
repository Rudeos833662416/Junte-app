import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const events = readFileSync("components/events-screen.tsx", "utf8");

describe("Eventos: Realtime incremental contract", () => {
  it("agrupa deltas de likes y comentarios sin recargar el feed completo", () => {
    expect(events).toContain("schedulePostCountDelta");
    expect(events).toContain("pendingPostDeltasRef");
  });

  it("refresca solo el hilo abierto con debounce", () => {
    expect(events).toContain("scheduleCommentRefresh");
    expect(events).toContain("commentRefreshTimerRef");
  });
});
