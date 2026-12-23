import { describe, expect, it } from "vitest";
import { upsertInboxConversation, type InboxMessage } from "../lib/chat-inbox";

const incoming: InboxMessage = {
  id: "m-1",
  sender_id: "peer-1",
  recipient_id: "me",
  body: "Hola",
  created_at: "2026-01-01T01:00:00.000Z",
  read_at: null,
};

describe("chat-inbox", () => {
  it("crea una conversación y cuenta un mensaje entrante no leído", () => {
    expect(upsertInboxConversation([], incoming, "me", { name: "Ana", avatarUrl: "avatar" })).toEqual([
      {
        otherId: "peer-1",
        name: "Ana",
        avatarUrl: "avatar",
        lastBody: "Hola",
        lastAt: incoming.created_at,
        lastMessageId: "m-1",
        lastFromMe: false,
        lastStatus: null,
        unread: 1,
      },
    ]);
  });

  it("actualiza la conversación existente sin duplicarla", () => {
    const current = upsertInboxConversation([], incoming, "me");
    const next = upsertInboxConversation(current, {
      ...incoming,
      id: "m-2",
      body: "¿Vienes?",
      created_at: "2026-01-01T02:00:00.000Z",
    }, "me");
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ lastBody: "¿Vienes?", lastAt: "2026-01-01T02:00:00.000Z", unread: 2 });
  });

  it("no aumenta unread para mensajes enviados por el usuario actual", () => {
    const sent: InboxMessage = { ...incoming, sender_id: "me", recipient_id: "peer-1" };
    expect(upsertInboxConversation([], sent, "me")[0].unread).toBe(0);
  });
});
