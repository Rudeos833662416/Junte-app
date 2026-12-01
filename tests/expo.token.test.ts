import { describe, expect, it } from "vitest";

const token = process.env.EXPO_TOKEN?.trim();
const shouldRun = process.env.RUN_EXPO_TOKEN_TEST === "1" && Boolean(token);

describe("Expo account token", () => {
  it.skipIf(!shouldRun)("authenticates against the Expo user endpoint", async () => {
    const projectId = "3d49f27e-cc76-40ba-a126-0f549a1d4e08";
    const response = await fetch(`https://api.expo.dev/v2/projects/${projectId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.ok, `Expo token rejected with HTTP ${response.status}`).toBe(true);
    const payload = (await response.json()) as { data?: { fullName?: string; accountId?: string } };
    expect(payload.data?.fullName).toBe("@greyradafterglow/socialsip");
    expect(payload.data?.accountId).toBeTruthy();
  }, 20_000);
});
