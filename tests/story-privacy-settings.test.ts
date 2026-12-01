import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canViewerSeeStory,
  createStoryPrivacySettings,
  filterStoryNotificationRecipients,
  loadStoryPrivacySettings,
  normalizeStoryPrivacyMode,
  saveStoryPrivacySettings,
  storyPrivacyStorageKey,
  storyPrivacySummary,
  storyVisibilityFromPrivacy,
} from "../lib/story-privacy-settings";

const memory = new Map<string, string>();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => memory.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      memory.set(key, value);
    },
    removeItem: async (key: string) => {
      memory.delete(key);
    },
  },
}));

describe("story-privacy-settings", () => {
  beforeEach(() => {
    memory.clear();
  });

  it("normalizes legacy privacy modes", () => {
    expect(normalizeStoryPrivacyMode("public")).toBe("everyone");
    expect(normalizeStoryPrivacyMode("all_friends")).toBe("friends");
    expect(normalizeStoryPrivacyMode("close_friends")).toBe("friends");
    expect(normalizeStoryPrivacyMode("friends_except")).toBe("friends_except");
  });

  it("maps visibility for publish", () => {
    expect(storyVisibilityFromPrivacy("everyone")).toBe("public");
    expect(storyVisibilityFromPrivacy("friends")).toBe("friends");
    expect(storyVisibilityFromPrivacy("friends_except")).toBe("friends");
    expect(storyVisibilityFromPrivacy("only_share_with")).toBe("friends");
  });

  it("persists settings locally by user", async () => {
    const userId = "user-a";
    const saved = await saveStoryPrivacySettings(
      userId,
      createStoryPrivacySettings({
        mode: "friends_except",
        excludedUserIds: ["b", "c"],
      }),
    );
    expect(saved.mode).toBe("friends_except");
    expect(saved.excludedUserIds).toEqual(["b", "c"]);
    expect(memory.has(storyPrivacyStorageKey(userId))).toBe(true);

    const loaded = await loadStoryPrivacySettings(userId);
    expect(loaded.mode).toBe("friends_except");
    expect(loaded.excludedUserIds).toEqual(["b", "c"]);
  });

  it("canViewerSeeStory covers the four rules", () => {
    const authorId = "author";
    const friends = new Set(["f1", "f2", "f3"]);

    expect(
      canViewerSeeStory({
        authorId,
        viewerId: authorId,
        mode: "only_share_with",
        includedUserIds: [],
        authorFriendIds: friends,
      }),
    ).toBe(true);

    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "stranger",
        mode: "everyone",
        authorFriendIds: friends,
      }),
    ).toBe(true);

    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "f1",
        mode: "friends",
        authorFriendIds: friends,
      }),
    ).toBe(true);
    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "stranger",
        mode: "friends",
        authorFriendIds: friends,
      }),
    ).toBe(false);

    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "f1",
        mode: "friends_except",
        excludedUserIds: ["f1"],
        authorFriendIds: friends,
      }),
    ).toBe(false);
    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "f2",
        mode: "friends_except",
        excludedUserIds: ["f1"],
        authorFriendIds: friends,
      }),
    ).toBe(true);

    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "f1",
        mode: "only_share_with",
        includedUserIds: ["f1"],
        authorFriendIds: friends,
      }),
    ).toBe(true);
    expect(
      canViewerSeeStory({
        authorId,
        viewerId: "f2",
        mode: "only_share_with",
        includedUserIds: ["f1"],
        authorFriendIds: friends,
      }),
    ).toBe(false);
  });

  it("filters push recipients with the same rules", () => {
    const recipients = filterStoryNotificationRecipients({
      authorId: "author",
      candidateUserIds: ["author", "f1", "f2", "f3", "x"],
      mode: "friends_except",
      excludedUserIds: ["f2"],
      authorFriendIds: ["f1", "f2", "f3"],
    });
    expect(recipients.sort()).toEqual(["f1", "f3"]);

    const only = filterStoryNotificationRecipients({
      authorId: "author",
      candidateUserIds: ["f1", "f2", "f3"],
      mode: "only_share_with",
      includedUserIds: ["f2"],
      authorFriendIds: ["f1", "f2", "f3"],
    });
    expect(only).toEqual(["f2"]);
  });

  it("builds readable summaries", () => {
    expect(storyPrivacySummary(createStoryPrivacySettings({ mode: "everyone" }))).toContain("Todos");
    expect(
      storyPrivacySummary(
        createStoryPrivacySettings({ mode: "friends_except", excludedUserIds: ["a", "b", "c"] }),
      ),
    ).toBe("3 amigos excluidos");
    expect(
      storyPrivacySummary(
        createStoryPrivacySettings({ mode: "only_share_with", includedUserIds: ["a"] }),
      ),
    ).toBe("1 amigo seleccionado");
  });
});
