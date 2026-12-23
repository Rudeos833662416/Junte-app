import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const push = readFileSync(resolve(root, "lib/push-notifications.ts"), "utf8");
const layout = readFileSync(resolve(root, "app/_layout.tsx"), "utf8");
const actions = readFileSync(resolve(root, "lib/notification-chat-actions.ts"), "utf8");
const auth = readFileSync(resolve(root, "hooks/use-auth.ts"), "utf8");
const chat = readFileSync(resolve(root, "app/chat/[id].tsx"), "utf8");

describe("push client phase1 contract", () => {
  it("clears installation token on logout", () => {
    expect(push).toContain("clearPushTokenForLogout");
    expect(auth).toContain("clearPushTokenForLogout");
  });
  it("dismisses chat notifications when opening a conversation", () => {
    expect(push).toContain("dismissChatNotificationsForPeer");
    expect(chat).toContain("dismissChatNotificationsForPeer");
  });
  it("dedups notification actions at module level", () => {
    expect(push).toContain("claimNotificationResponseKey");
    expect(actions).toContain("deterministicClientMessageId");
  });
  it("registers the closed-app reply task before the router loads", () => {
    const entry = readFileSync(resolve(root, "index.js"), "utf8");
    expect(JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).main).toBe("index.js");
    expect(entry.indexOf("notification-background-task")).toBeLessThan(entry.indexOf("expo-router/entry"));
  });
  it("listens for token rotation", () => {
    expect(layout).toContain("addPushTokenListener");
  });
});
