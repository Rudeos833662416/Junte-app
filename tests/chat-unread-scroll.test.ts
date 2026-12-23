import { describe, expect, it } from "vitest";
import { findOldestUnreadIndex } from "../lib/chat-message-model";

describe("findOldestUnreadIndex", () => {
  const me = "user-me";
  const other = "user-other";

  it("returns -1 when empty or all mine/read", () => {
    expect(findOldestUnreadIndex([], me)).toBe(-1);
    expect(
      findOldestUnreadIndex(
        [{ sender_id: me, read_at: null }, { sender_id: other, read_at: "2024-01-01" }],
        me,
      ),
    ).toBe(-1);
  });

  it("returns highest index among unread from other (oldest in newest-first list)", () => {
    const messages = [
      { sender_id: other, read_at: null },
      { sender_id: me, read_at: null },
      { sender_id: other, read_at: null },
      { sender_id: other, read_at: "2024-01-01" },
    ];
    expect(findOldestUnreadIndex(messages, me)).toBe(2);
  });

  it("ignores pending rows", () => {
    const messages = [
      { sender_id: other, read_at: null, pending: true },
      { sender_id: other, read_at: null, pending: false },
    ];
    expect(findOldestUnreadIndex(messages, me)).toBe(1);
  });
});
