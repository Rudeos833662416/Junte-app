import { describe, expect, it } from "vitest";
import { getChatMessageActionPolicy } from "../lib/chat-message-actions-policy";

describe("acciones contextuales del Chat", () => {
  it("permite reaccionar a un mensaje recibido sin habilitar lectura como efecto secundario", () => {
    const policy = getChatMessageActionPolicy({
      id: "8f3c2a1e-7b6d-4c90-9d41-2a8e5f6b7c10",
      senderId: "friend-1",
      currentUserId: "user-1",
      pending: false,
      deleted: false,
      hasMedia: false,
    });

    expect(policy.canReact).toBe(true);
    expect(policy.canMarkAsRead).toBe(true);
    expect(policy.canDelete).toBe(false);
    expect(policy.readActionRequiredForReaction).toBe(false);
  });

  it("permite eliminar y editar un mensaje propio sin habilitar marcarlo como leído", () => {
    const policy = getChatMessageActionPolicy({
      id: "8f3c2a1e-7b6d-4c90-9d41-2a8e5f6b7c10",
      senderId: "user-1",
      currentUserId: "user-1",
      pending: false,
      deleted: false,
      hasMedia: false,
    });

    expect(policy.canDelete).toBe(true);
    expect(policy.canEdit).toBe(true);
    expect(policy.canMarkAsRead).toBe(false);
    expect(policy.readActionRequiredForDelete).toBe(false);
  });

  it("bloquea acciones remotas mientras el mensaje optimista no tiene ID definitivo", () => {
    const policy = getChatMessageActionPolicy({
      id: "local-message-1",
      senderId: "user-1",
      currentUserId: "user-1",
      pending: true,
      deleted: false,
      hasMedia: false,
    });

    expect(policy.canReact).toBe(false);
    expect(policy.canDelete).toBe(false);
    expect(policy.canEdit).toBe(false);
    expect(policy.canReply).toBe(false);
  });
});
