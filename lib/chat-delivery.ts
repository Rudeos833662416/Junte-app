import { useEffect } from "react";
import { AppState } from "react-native";
import { createRealtimeTopic } from "@/lib/realtime-manager";
import { supabase } from "@/lib/supabase";

/** Marca como recibidos los mensajes que ya llegaron a este dispositivo (sin marcarlos como leídos). */
export async function markAllDelivered(userId: string): Promise<boolean> {
  const { error } = await supabase
    .from("direct_messages")
    .update({ delivered_at: new Date().toISOString() })
    .eq("recipient_id", userId)
    .is("delivered_at", null);
  if (error) console.warn("Could not mark messages as delivered:", error.message);
  return !error;
}

/** Confirma un mensaje concreto. Repetirlo no cambia nada: conserva la primera fecha de entrega. */
async function markMessageDelivered(userId: string, messageId: string): Promise<boolean> {
  const { error } = await supabase
    .from("direct_messages")
    .update({ delivered_at: new Date().toISOString() })
    .eq("id", messageId)
    .eq("recipient_id", userId)
    .is("delivered_at", null);
  if (error) console.warn("Could not mark message as delivered:", error.message);
  return !error;
}

/**
 * Lee un push de mensaje tal como llega a la tarea en segundo plano (Expo manda los datos como texto JSON).
 * Devuelve null si no es un mensaje de chat.
 */
export function readChatPush(payload: unknown): { messageId: string | null } | null {
  const data = (payload as { data?: Record<string, unknown> | null } | null)?.data;
  if (!data) return null;
  try {
    const parsed = typeof data.dataString === "string" ? (JSON.parse(data.dataString) as Record<string, unknown> | null) : data;
    if (parsed?.activityType !== "direct_message") return null;
    return { messageId: typeof parsed.directMessageId === "string" && parsed.directMessageId ? parsed.directMessageId : null };
  } catch {
    return null;
  }
}

/** Mensajes que se están confirmando: el mismo push repetido no lanza otra ronda de reintentos. */
const acknowledging = new Map<string, Promise<boolean>>();

/**
 * Segunda palomita con la app cerrada: el push despierta el teléfono y se confirma la recepción.
 * Primero el mensaje del push; después, lo que hubiera quedado pendiente de avisos perdidos.
 * El remitente lo ve por Realtime. Si no hay red, se recupera al abrir la app.
 */
export function acknowledgeChatPush(messageId: string | null, retryDelays: readonly number[] = [0, 2_000, 5_000]): Promise<boolean> {
  const key = messageId ?? "";
  const current = acknowledging.get(key);
  if (current) return current;
  const attempt = runAcknowledge(messageId, retryDelays).finally(() => acknowledging.delete(key));
  acknowledging.set(key, attempt);
  return attempt;
}

async function runAcknowledge(messageId: string | null, retryDelays: readonly number[]): Promise<boolean> {
  for (const delay of retryDelays) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const { data, error } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId && !error) return false;
    if (!userId) continue;
    if (!messageId) {
      if (await markAllDelivered(userId)) return true;
      continue;
    }
    if (await markMessageDelivered(userId, messageId)) {
      await markAllDelivered(userId);
      return true;
    }
  }
  return false;
}

/** Se monta una vez para toda la app: el recibo no depende de abrir la conversación. */
export function useChatDeliveryReceipts(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void markAllDelivered(userId), 300);
    };
    const channel = supabase
      .channel(createRealtimeTopic(`chat-delivery-${userId}`))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${userId}` }, schedule)
      .subscribe((status) => {
        // También recupera lo que llegó mientras no había conexión.
        if (status === "SUBSCRIBED") schedule();
      });
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") schedule();
    });
    return () => {
      if (timer) clearTimeout(timer);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [userId]);
}
