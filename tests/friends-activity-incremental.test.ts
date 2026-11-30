import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const friends = readFileSync("app/(tabs)/friends.tsx", "utf8");
const activity = readFileSync("app/(tabs)/activity.tsx", "utf8");

describe("Amigos y Actividad: actualización incremental contract", () => {
  it("no vuelve a consultar Amigos por cada revisión global", () => {
    expect(friends).not.toContain("[fetchFriends, fetchPendingRequests, revision, user?.id]");
  });

  it("detiene las animaciones de la barra de Amigos al desmontar", () => {
    expect(friends).toContain("tabMotion.stopAnimation");
    expect(friends).toContain("tabIndicator.stopAnimation");
  });

  it("no vuelve a consultar Actividad por cada revisión global", () => {
    expect(activity).not.toContain("[loadActivities, revision, user]");
  });
});
