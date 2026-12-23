import { afterEach, describe, expect, it } from "vitest";
import {
  clearChatStore,
  getCachedInbox,
  getCachedMessagesSync,
  MAX_CACHED_MESSAGES,
  mergeCachedMessages,
  messagePreviewText,
  setCachedConversation,
  setCachedInbox,
  syncInboxPreview,
  type CachedChatMessage,
} from "../lib/chat-store";
import { reconcileLatestPage } from "../lib/chat-message-model";
import { getChatMessageActionPolicy } from "../lib/chat-message-actions-policy";

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const msg = (n: number, extra: Partial<CachedChatMessage> = {}): CachedChatMessage => ({
  id: `m${n}`, sender_id: "a", recipient_id: "b", body: `texto ${n}`, created_at: at(n), read_at: null, ...extra,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(to - i));

afterEach(() => clearChatStore());

describe("historial del chat", () => {
  it("conserva los mensajes antiguos al pasar del límite de caché", () => {
    const merged = mergeCachedMessages(range(101, 180), range(51, 100));
    expect(merged).toHaveLength(130);
    expect(merged[129].id).toBe("m51");
    setCachedConversation("b", merged);
    expect(getCachedMessagesSync("b")).toHaveLength(MAX_CACHED_MESSAGES);
  });

  it("no repinta nada si el servidor devuelve lo mismo", () => {
    const current = range(1, 5);
    expect(mergeCachedMessages(current, range(1, 5))).toBe(current);
  });

  it("sustituye el envío local por el definitivo sin duplicar", () => {
    const local = msg(9, { id: "local-x", client_message_id: "x", pending: true, audio_url: "file:///nota.m4a" });
    const merged = mergeCachedMessages([local], [msg(9, { client_message_id: "x", delivered_at: at(10) })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: "m9", pending: false, audio_url: "file:///nota.m4a", delivered_at: at(10) });
  });

  it("actualiza reacciones, incluida la retirada", () => {
    const merged = mergeCachedMessages([msg(1, { reactions: { a: "👍" } })], [msg(1, { reactions: {} })]);
    expect(merged[0].reactions).toEqual({});
  });
});

describe("sincronización de la última página", () => {
  it("quita lo oculto o borrado en el servidor y respeta envíos y mensajes recién llegados", () => {
    const failed = msg(4, { id: "local-f", mutationStatus: "failed" });
    const current = [msg(9), msg(5), failed, msg(3), msg(2)];
    expect(reconcileLatestPage(current, [msg(5), msg(2)], 50).map((m) => m.id)).toEqual(["m9", "m5", "local-f", "m2"]);
  });

  it("conserva el historial antiguo si enlaza y lo suelta si queda un hueco", () => {
    expect(reconcileLatestPage(range(1, 10), range(8, 10), 3)).toHaveLength(10);
    expect(reconcileLatestPage(range(1, 10), range(50, 52), 3)).toHaveLength(0);
  });
});

describe("bandeja", () => {
  it("describe adjuntos y mensajes eliminados", () => {
    expect(messagePreviewText({ body: "", kind: "image" })).toBe("📷 Foto");
    expect(messagePreviewText({ body: "Nota de voz", kind: "voice_note" })).toBe("🎤 Nota de voz");
    expect(messagePreviewText({ body: "x", kind: "image", deleted_at: at(1) })).toBe("Mensaje eliminado");
  });

  it("al eliminar el último mensaje muestra el anterior", () => {
    setCachedInbox([{ otherId: "b", name: "B", avatarUrl: null, lastBody: "texto 2", lastAt: at(2), unread: 0, lastMessageId: "m2" }]);
    syncInboxPreview("b", [msg(1)], "a");
    expect(getCachedInbox()[0]).toMatchObject({ lastBody: "texto 1", lastMessageId: "m1", lastFromMe: true });
    syncInboxPreview("b", [], "a");
    expect(getCachedInbox()).toHaveLength(0);
  });
});

describe("eliminar para mí", () => {
  const base = { id: "8f3c2a1e-7b6d-4c90-9d41-2a8e5f6b7c10", currentUserId: "yo", pending: false, deleted: false, hasMedia: false };
  it("se ofrece en mensajes ajenos sin permitir eliminarlos para todos", () => {
    expect(getChatMessageActionPolicy({ ...base, senderId: "otro" })).toMatchObject({ canReact: true, canDelete: false, canDeleteForMe: true });
  });
  it("se ofrece en mensajes propios, eliminados o que no se enviaron", () => {
    expect(getChatMessageActionPolicy({ ...base, senderId: "yo" })).toMatchObject({ canReact: true, canDelete: true, canDeleteForMe: true });
    expect(getChatMessageActionPolicy({ ...base, senderId: "yo", deleted: true })).toMatchObject({ canDelete: false, canDeleteForMe: true });
    expect(getChatMessageActionPolicy({ ...base, id: "local-1", senderId: "yo", pending: true, failed: true })).toMatchObject({ canReply: false, canDeleteForMe: true });
  });
});
