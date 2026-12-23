/** Estados de un mensaje propio, en el orden en que avanzan. */
export type MessageStatus = "failed" | "sending" | "sent" | "delivered" | "read";

const RANK: Record<MessageStatus, number> = { failed: 0, sending: 0, sent: 1, delivered: 2, read: 3 };

type StatusFields = {
  read_at?: string | null;
  delivered_at?: string | null;
  pending?: boolean;
  mutationStatus?: string;
};

/** Única traducción de fechas a palomitas: la usan el chat y la bandeja. */
export function messageStatus(message: StatusFields): MessageStatus {
  if (message.read_at) return "read";
  if (message.delivered_at) return "delivered";
  if (message.mutationStatus === "failed") return "failed";
  if (message.pending) return "sending";
  return "sent";
}

/** Un evento atrasado nunca devuelve el mismo mensaje a un estado anterior. */
export function advanceStatus(previous: MessageStatus | null | undefined, next: MessageStatus | null): MessageStatus | null {
  if (!previous || !next) return next ?? previous ?? null;
  return RANK[next] >= RANK[previous] ? next : previous;
}

export const TICK_LABEL: Record<MessageStatus, string> = {
  failed: "No enviado",
  sending: "Enviando",
  sent: "Enviado",
  delivered: "Entregado",
  read: "Leído",
};
