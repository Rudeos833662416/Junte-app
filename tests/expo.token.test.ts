import { describe, expect, it } from "vitest";

// Prueba opcional contra la API de Expo: solo corre con RUN_EXPO_TOKEN_TEST=1 y un EXPO_TOKEN válido.
// El projectId, el propietario y el slug se leen de app.config.ts, de modo que no pueden
// desfasarse (antes estaban escritos a mano y apuntaban a otro proyecto y otra cuenta).
// Nunca imprime el token.
const token = process.env.EXPO_TOKEN?.trim();
const shouldRun = process.env.RUN_EXPO_TOKEN_TEST === "1" && Boolean(token);

describe("Expo account token", () => {
  it.skipIf(!shouldRun)("authenticates against the Expo project endpoint", async () => {
    const { default: config } = await import("../app.config");
    const projectId = (config.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    expect(projectId, "app.config.ts debe declarar extra.eas.projectId").toBeTruthy();

    const response = await fetch(`https://api.expo.dev/v2/projects/${projectId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.ok, `Expo token rejected with HTTP ${response.status}`).toBe(true);

    const payload = (await response.json()) as { data?: { fullName?: string; accountId?: string } };
    expect(payload.data?.fullName).toBe(`@${config.owner}/${config.slug}`);
    expect(payload.data?.accountId).toBeTruthy();
  }, 20_000);
});
