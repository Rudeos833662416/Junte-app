import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { avatarCacheKey } from "../lib/avatar-cache";

const root = process.cwd();

describe("tema, legibilidad y caché", () => {
  it("persiste el modo elegido y useColors respeta la preferencia", () => {
    const provider = readFileSync(resolve(root, "lib/theme-provider.tsx"), "utf8");
    const colors = readFileSync(resolve(root, "hooks/use-colors.ts"), "utf8");
    expect(provider).toContain("THEME_PREFERENCE_KEY");
    expect(provider).toContain("AsyncStorage.setItem");
    expect(colors).toContain("useThemeContext");
  });

  it("define un color legible sobre el naranja de marca", () => {
    const theme = readFileSync(resolve(root, "theme.config.js"), "utf8");
    expect(theme).toContain("onPrimary");
    expect(theme).toContain("#17120E");
  });

  it("usa caché persistente para fotos, portadas y estados", () => {
    const profile = readFileSync(resolve(root, "app/(tabs)/profile.tsx"), "utf8");
    const stories = readFileSync(resolve(root, "app/(tabs)/stories.tsx"), "utf8");
    const friends = readFileSync(resolve(root, "app/(tabs)/friends.tsx"), "utf8");
    expect(profile).toContain('cachePolicy="memory-disk"');
    expect(stories).not.toContain('cachePolicy="none"');
    expect(friends).not.toContain('cachePolicy="none"');
  });

  it("unifica las claves de avatar sin duplicar por cache-bust", () => {
    const base = "https://example.supabase.co/storage/v1/object/public/profiles/u/avatar.jpg";
    expect(avatarCacheKey(`${base}?t=123`)).toBe(avatarCacheKey(`${base}?t=456`));
    expect(avatarCacheKey(`${base}?download=1&t=123`)).toContain("download=1");
    expect(avatarCacheKey(base, "updated-at")).toContain(":vupdated-at");
  });

  it("usa memory-disk y no altera los contratos de push", () => {
    const helper = readFileSync(resolve(root, "lib/avatar-cache.ts"), "utf8");
    const pushClient = readFileSync(resolve(root, "lib/push-notifications.ts"), "utf8");
    const routing = readFileSync(resolve(root, "lib/notification-routing.ts"), "utf8");
    const edgeFunction = readFileSync(resolve(root, "supabase/functions/notify-activity/index.ts"), "utf8");
    expect(helper).toContain('AVATAR_CACHE_POLICY = "memory-disk"');
    expect(pushClient).not.toContain("avatarCacheKey");
    expect(routing).toContain("actorAvatarUrl");
    expect(edgeFunction).toContain("actorAvatarUrl");
  });
});
