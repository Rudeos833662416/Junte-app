import * as Notifications from "expo-notifications";
import { supabase } from "@/lib/supabase";
import { CHAT_MESSAGE_COLUMNS, reconcileLatestPage, type ChatMessage } from "@/lib/chat-message-model";
import {
  flushChatStorePersist,
  getCachedMessagesSync,
  hydrateChatStore,
  hydrateConversation,
  mergeCachedMessages,
  setCachedConversation,
} from "@/lib/chat-store";
import {
  applyLocalMarkChatRead,
  applyLocalOutboundChatMessage,
  CHAT_PUSH_CHANNEL_ID,
  claimNotificationResponseKey,
  deterministicClientMessageId,
  invokeNotificationAction,
  quickBrindarMessage,
  reportPushActionFailure,
  sendDirectMessage,
} from "@/lib/push-notifications";
import { notificationResponseKey } from "@/lib/notification-routing";

export type ChatActionResponse = {
  actionIdentifier: string;
  userText?: string;
  notification: { request: { identifier: string; content: { title?: string | null; data?: unknown; dataString?: unknown } } };
};

type ChatActionData = { senderId?: string; chatId?: string; actionToken?: string; actorName?: string };

/** En segundo plano Android entrega `dataString` sin convertir; con la app abierta llega `data`. */
export function readNotificationData(response: ChatActionResponse): ChatActionData {
  const { data, dataString } = response.notification.request.content;
  if (typeof dataString === "string") {
    try {
      const parsed = JSON.parse(dataString) as unknown;
      if (parsed && typeof parsed === "object") return parsed as ChatActionData;
    } catch {
      /* se usa data */
    }
  }
  return data && typeof data === "object" ? (data as ChatActionData) : {};
}

export function isChatNotificationAction(actionIdentifier: string) {
  return actionIdentifier === "CHAT_REPLY" || actionIdentifier === "CHAT_MARK_READ" || quickBrindarMessage(actionIdentifier) !== null;
}

/** Deja la última página completa en caché para que el chat se abra ya pintado. */
export async function prefetchNotificationChat(peerId: string, userId: string) {
  const { data, error } = await supabase
    .from("direct_messages")
    .select(CHAT_MESSAGE_COLUMNS)
    .or(`and(sender_id.eq.${userId},recipient_id.eq.${peerId}),and(sender_id.eq.${peerId},recipient_id.eq.${userId})`)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error || !data) return;
  await hydrateChatStore(userId);
  await hydrateConversation(userId, peerId);
  const rows = data as unknown as ChatMessage[];
  const current = getCachedMessagesSync(peerId) as ChatMessage[];
  setCachedConversation(peerId, mergeCachedMessages(reconcileLatestPage(current, rows, 50), rows));
}

/** El mensaje queda pendiente en el chat, que lo reenvía al abrirse con el mismo client_message_id. */
async function notifyReplyFailed(userId: string | null, peerId: string, name: string, body: string) {
  if (userId) await flushChatStorePersist().catch(() => undefined);
  await Notifications.scheduleNotificationAsync({
    content: {
      title: name,
      body: userId ? "Tu respuesta no se envió. Abre el chat y se reenviará." : `Tu respuesta no se envió: ${body}`,
      data: { screen: "chat", senderId: peerId },
    },
    trigger: { channelId: CHAT_PUSH_CHANNEL_ID },
  }).catch(() => undefined);
}

/**
 * Responder, marcar como leído y respuestas rápidas. Lo usan el listener de la app abierta y la
 * tarea en segundo plano; la clave reclamada y el client_message_id fijo impiden enviar dos veces.
 */
export async function handleChatNotificationAction(response: ChatActionResponse, userId: string | null): Promise<void> {
  if (!isChatNotificationAction(response.actionIdentifier)) return;
  if (!claimNotificationResponseKey(notificationResponseKey(response))) return;
  const { identifier } = response.notification.request;
  const data = readNotificationData(response);
  const peerId = data.senderId || data.chatId;
  const dismiss = () => Notifications.dismissNotificationAsync(identifier).catch(() => undefined);

  if (response.actionIdentifier === "CHAT_MARK_READ") {
    await dismiss();
    if (userId && peerId) await applyLocalMarkChatRead(userId, peerId);
    const edge = await invokeNotificationAction({ actionToken: data.actionToken, action: "mark_read", userId });
    if (edge.ok) return;
    // El token caduca a los 15 min: después se usa la sesión guardada.
    const { error } =
      userId && peerId
        ? await supabase.from("direct_messages").update({ read_at: new Date().toISOString() }).eq("sender_id", peerId).eq("recipient_id", userId).is("read_at", null)
        : { error: { message: "no_session" } };
    if (error) await reportPushActionFailure(userId, "mark_read", error.message);
    return;
  }

  const quickMessage = quickBrindarMessage(response.actionIdentifier);
  const body = quickMessage ?? response.userText?.trim() ?? "";
  if (!peerId || !body) return;
  const clientMessageId = deterministicClientMessageId(identifier, response.actionIdentifier);
  const local = { peerId, body, clientMessageId };
  if (userId) {
    // Con la app cerrada la caché está vacía: sin esto se guardaría solo la respuesta, sin el historial.
    await hydrateChatStore(userId).catch(() => undefined);
    await hydrateConversation(userId, peerId).catch(() => undefined);
    await applyLocalOutboundChatMessage({ userId, ...local });
  }

  const edge = await invokeNotificationAction({
    actionToken: data.actionToken,
    action: quickMessage ? "brindar_reply" : "reply",
    body,
    clientMessageId,
    userId,
  });
  let failure: string | null = edge.ok ? null : "no_session";
  if (!edge.ok && userId) {
    const fallback = await sendDirectMessage(userId, peerId, body, clientMessageId);
    failure = fallback.error ? fallback.error.message ?? "send failed" : null;
  }
  // Android deja la notificación "enviando…" hasta que se retira.
  await dismiss();
  if (failure) {
    await reportPushActionFailure(userId, response.actionIdentifier, failure);
    await notifyReplyFailed(userId, peerId, data.actorName || response.notification.request.content.title || "Chat", body);
    return;
  }
  if (!quickMessage) {
    // Responder implica haber leído, como al contestar dentro del chat.
    if (edge.ok) await invokeNotificationAction({ actionToken: data.actionToken, action: "mark_read", userId });
    if (userId) await applyLocalMarkChatRead(userId, peerId);
  }
  if (userId) {
    await prefetchNotificationChat(peerId, userId).catch(() => undefined);
    await flushChatStorePersist();
  }
}
