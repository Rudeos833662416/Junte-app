import { describe, expect, it, vi } from "vitest";

import { applyInboxMessageStatusUpdate, upsertInboxConversation, type InboxMessage } from "../lib/chat-inbox";
import {
  clearChatStore,
  getCachedInbox,
  getCachedMessagesSync,
  mergeInboxFromServer,
  removeCachedConversation,
  setCachedConversation,
  setCachedInbox,
  type CachedConversation,
} from "../lib/chat-store";
import { advanceStatus, messageStatus } from "../lib/message-status";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) },
}));

const at = (minute: number) => `2026-12-23T10:${String(minute).padStart(2, "0")}:00.000Z`;
const conv = (otherId: string, minute: number, extra: Partial<CachedConversation> = {}): CachedConversation => ({
  otherId, name: otherId, avatarUrl: null, lastBody: "hola", lastAt: at(minute), unread: 0, lastMessageId: `m-${otherId}`, lastFromMe: true, lastStatus: "sent", ...extra,
});
const row = (extra: Partial<InboxMessage> = {}): InboxMessage => ({ id: "m-b", sender_id: "me", recipient_id: "b", body: "hola", created_at: at(1), read_at: null, delivered_at: null, ...extra });

describe("palomitas", () => {
  it("traduce las fechas del servidor", () => {
    expect(messageStatus({ pending: true })).toBe("sending");
    expect(messageStatus({})).toBe("sent");
    expect(messageStatus({ delivered_at: at(1) })).toBe("delivered");
    expect(messageStatus({ delivered_at: at(1), read_at: at(2) })).toBe("read");
    expect(messageStatus({ mutationStatus: "failed" })).toBe("failed");
  });

  it("nunca retrocede dentro del mismo mensaje", () => {
    expect(advanceStatus("read", "delivered")).toBe("read");
    expect(advanceStatus("sending", "sent")).toBe("sent");
    expect(advanceStatus("sending", "failed")).toBe("failed");
    const read = applyInboxMessageStatusUpdate([conv("b", 1)], row({ delivered_at: at(2), read_at: at(3) }), "me");
    expect(read[0].lastStatus).toBe("read");
    expect(applyInboxMessageStatusUpdate(read, row({ delivered_at: at(2) }), "me")[0].lastStatus).toBe("read");
    expect(upsertInboxConversation(read, row(), "me")[0].lastStatus).toBe("read");
    expect(mergeInboxFromServer(read, [conv("b", 1, { lastStatus: "delivered" })], read, 20)[0].lastStatus).toBe("read");
  });

  it("un mensaje nuevo sí empieza en enviado", () => {
    const read = [conv("b", 1, { lastStatus: "read" })];
    expect(upsertInboxConversation(read, row({ id: "m-2", created_at: at(5) }), "me")[0].lastStatus).toBe("sent");
  });
});

describe("bandeja y conversaciones eliminadas", () => {
  it("quita lo que el servidor ya no devuelve y conserva lo que cambió durante la carga", () => {
    const before = [conv("a", 1), conv("b", 2)];
    const current = [conv("c", 9), ...before];
    expect(mergeInboxFromServer(current, [conv("a", 1)], before, 20).map((item) => item.otherId)).toEqual(["c", "a"]);
  });

  it("con la página llena no da por eliminadas las conversaciones más antiguas", () => {
    const before = [conv("a", 5), conv("gone", 4), conv("b", 3), conv("old", 1)];
    expect(mergeInboxFromServer(before, [conv("a", 5), conv("b", 3)], before, 2).map((item) => item.otherId)).toEqual(["a", "b", "old"]);
  });

  it("una conversación eliminada no reaparece con una respuesta atrasada, pero sí con un mensaje nuevo", () => {
    clearChatStore();
    setCachedInbox([conv("a", 1), conv("b", 2)]);
    setCachedConversation("b", [{ id: "m-b", sender_id: "me", recipient_id: "b", body: "hola", created_at: at(2), read_at: null }]);
    const before = getCachedInbox();
    removeCachedConversation("b");
    expect(getCachedMessagesSync("b")).toEqual([]);
    expect(mergeInboxFromServer(getCachedInbox(), [conv("b", 2), conv("a", 1)], before, 20).map((item) => item.otherId)).toEqual(["a"]);
    expect(mergeInboxFromServer(getCachedInbox(), [conv("b", 7), conv("a", 1)], before, 20).map((item) => item.otherId)).toEqual(["b", "a"]);
  });

  it("si el servidor falla se restaura con sus mensajes", () => {
    clearChatStore();
    setCachedInbox([conv("b", 2)]);
    setCachedConversation("b", [{ id: "m-b", sender_id: "me", recipient_id: "b", body: "hola", created_at: at(2), read_at: null }]);
    removeCachedConversation("b")();
    expect(getCachedInbox().map((item) => item.otherId)).toEqual(["b"]);
    expect(getCachedMessagesSync("b")).toHaveLength(1);
  });
});
