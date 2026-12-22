import type { ChatRowMessage } from "@/components/chat-message-row";

export type ChatLocationPayload = {
  name?: string;
  address?: string;
  lat?: number;
  lng?: number;
  venue_id?: number | null;
};

export type ChatMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  delivered_at?: string | null;
  client_message_id?: string | null;
  pending?: boolean;
  mutationStatus?: "failed";
  story_id?: number | null;
  kind?: string;
  audio_path?: string | null;
  audio_url?: string | null;
  media_path?: string | null;
  media_type?: string | null;
  media_url?: string | null;
  duration_ms?: number | null;
  reply_to_message_id?: string | null;
  reply_to_body?: string | null;
  reply_to_sender_id?: string | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  reactions?: Record<string, string>;
  location_payload?: ChatLocationPayload | null;
  trim_start_ms?: number | null;
  trim_end_ms?: number | null;
  is_muted?: boolean | null;
  overlay_text?: string | null;
};

export function newClientMessageId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function toChatMessage(row: ChatRowMessage): ChatMessage {
  const raw = row.location_payload;
  const location_payload =
    raw && typeof raw === "object"
      ? {
          name: typeof (raw as { name?: unknown }).name === "string" ? (raw as { name: string }).name : undefined,
          address:
            typeof (raw as { address?: unknown }).address === "string"
              ? (raw as { address: string }).address
              : undefined,
          lat: typeof (raw as { lat?: unknown }).lat === "number" ? (raw as { lat: number }).lat : undefined,
          lng: typeof (raw as { lng?: unknown }).lng === "number" ? (raw as { lng: number }).lng : undefined,
          venue_id:
            typeof (raw as { venue_id?: unknown }).venue_id === "number"
              ? (raw as { venue_id: number }).venue_id
              : null,
        }
      : null;
  return { ...row, location_payload };
}

/** Lista newest-first (índice 0 = más reciente). Índice del no leído más antiguo del otro. */
export function findOldestUnreadIndex(
  messages: readonly { sender_id: string; read_at: string | null; pending?: boolean }[],
  myUserId: string | undefined,
): number {
  if (!myUserId) return -1;
  let oldest = -1;
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.sender_id !== myUserId && !message.read_at && !message.pending) {
      oldest = i;
    }
  }
  return oldest;
}

export function countMessageReactions(reactions?: Record<string, string>) {
  const counts: Record<string, number> = {};
  for (const emoji of Object.values(reactions ?? {})) counts[emoji] = (counts[emoji] ?? 0) + 1;
  return counts;
}
