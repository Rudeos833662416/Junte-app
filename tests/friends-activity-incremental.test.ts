import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const friends = readFileSync("app/(tabs)/friends.tsx", "utf8");
const activity = readFileSync("app/(tabs)/activity.tsx", "utf8");

describe("Amigos y Actividad: actualización incremental contract", () => {
  it("no vuelve a consultar Amigos por cada revisión global", () => {
    expect(friends).not.toContain("[fetchFriends, fetchPendingRequests, revision, user?.id]");
  });

  it("detiene las animaciones de la barra de Amigos al desmontar", () => {
    expect(friends).toContain("tabIndicator.stopAnimation");
  });

  it("los mensajes no aparecen ni cuentan en la campana, y su push no se toca", () => {
    const badge = readFileSync("components/activity-unread-badge.tsx", "utf8");
    // Lista y «Limpiar» en la pantalla; contador en la campana.
    expect(activity.match(/\.neq\("type", "direct_message"\)/g)).toHaveLength(2);
    expect(badge).toContain('.neq("type", "direct_message")');
    expect(readFileSync("supabase/functions/notify-activity/index.ts", "utf8")).toContain("direct_message");
  });

  it("no vuelve a consultar Actividad por cada revisión global", () => {
    expect(activity).not.toContain("[loadActivities, revision, user]");
  });
});
