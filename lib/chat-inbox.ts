import type { CachedConversation } from "./chat-store";

export type InboxMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
};

type ProfilePreview = { name?: string | null; avatarUrl?: string | null };

export function upsertInboxConversation(
  conversations: readonly CachedConversation[],
  message: InboxMessage,
  currentUserId: string,
  profile: ProfilePreview = {},
) {
  const otherId = message.sender_id === currentUserId ? message.recipient_id : message.sender_id;
  const existing = conversations.find((item) => item.otherId === otherId);
  const next: CachedConversation = {
    otherId,
    name: profile.name?.trim() || existing?.name || "Chat",
    avatarUrl: profile.avatarUrl ?? existing?.avatarUrl ?? null,
    lastBody: message.body,
    lastAt: message.created_at,
    unread: (existing?.unread ?? 0) + (message.recipient_id === currentUserId && !message.read_at ? 1 : 0),
  };
  return [next, ...conversations.filter((item) => item.otherId !== otherId)]
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}
