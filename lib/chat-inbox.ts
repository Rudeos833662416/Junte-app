import { advanceStatus, messageStatus } from "./message-status";
import { messagePreviewText, type CachedConversation, type InboxLastStatus } from "./chat-store";

export type InboxMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  delivered_at?: string | null;
  deleted_at?: string | null;
  kind?: string | null;
};

type ProfilePreview = { name?: string | null; avatarUrl?: string | null };

export function statusFromMessage(
  message: Pick<InboxMessage, "read_at" | "delivered_at"> & { pending?: boolean; mutationStatus?: string },
  fromMe: boolean,
): InboxLastStatus | null {
  if (!fromMe) return null;
  return messageStatus(message);
}

export function upsertInboxConversation(
  conversations: readonly CachedConversation[],
  message: InboxMessage,
  currentUserId: string,
  profile: ProfilePreview = {},
) {
  const otherId = message.sender_id === currentUserId ? message.recipient_id : message.sender_id;
  const existing = conversations.find((item) => item.otherId === otherId);
  const fromMe = message.sender_id === currentUserId;
  const sameMessage = Boolean(existing?.lastMessageId && existing.lastMessageId === message.id);
  const next: CachedConversation = {
    otherId,
    name: profile.name?.trim() || existing?.name || "Chat",
    avatarUrl: profile.avatarUrl ?? existing?.avatarUrl ?? null,
    lastBody: messagePreviewText(message),
    lastAt: message.created_at,
    lastMessageId: message.id,
    lastFromMe: fromMe,
    // El aviso INSERT puede llegar después de la lectura del mismo mensaje.
    lastStatus: sameMessage ? advanceStatus(existing?.lastStatus, statusFromMessage(message, fromMe)) : statusFromMessage(message, fromMe),
    unread:
      (existing?.unread ?? 0) +
      (!sameMessage && message.recipient_id === currentUserId && !message.read_at && !message.deleted_at ? 1 : 0),
  };
  return [next, ...conversations.filter((item) => item.otherId !== otherId)].sort((a, b) =>
    a.lastAt < b.lastAt ? 1 : -1,
  );
}

export function applyInboxMessageStatusUpdate(
  conversations: readonly CachedConversation[],
  message: InboxMessage,
  currentUserId: string,
) {
  const otherId = message.sender_id === currentUserId ? message.recipient_id : message.sender_id;
  const fromMe = message.sender_id === currentUserId;
  return conversations.map((item) => {
    if (item.otherId !== otherId) return item;
    const isLastById = item.lastMessageId && item.lastMessageId === message.id;
    const isLastByTime = !item.lastMessageId && item.lastAt && message.created_at >= item.lastAt;
    if (!isLastById && !isLastByTime) {
      if (message.created_at > item.lastAt) {
        return {
          ...item,
          lastBody: messagePreviewText(message) || item.lastBody,
          lastAt: message.created_at,
          lastMessageId: message.id,
          lastFromMe: fromMe,
          lastStatus: statusFromMessage(message, fromMe),
          unread:
            message.recipient_id === currentUserId && message.read_at
              ? Math.max(0, item.unread - 1)
              : item.unread,
        };
      }
      if (message.recipient_id === currentUserId && message.read_at && item.unread > 0) {
        return { ...item, unread: Math.max(0, item.unread - 1) };
      }
      return item;
    }
    return {
      ...item,
      lastMessageId: message.id,
      lastFromMe: fromMe,
      lastStatus: fromMe ? advanceStatus(item.lastStatus, statusFromMessage(message, fromMe)) : null,
      lastBody: messagePreviewText(message) || item.lastBody,
      unread:
        message.recipient_id === currentUserId && message.read_at
          ? Math.max(0, item.unread - (item.unread > 0 ? 1 : 0))
          : item.unread,
    };
  });
}
