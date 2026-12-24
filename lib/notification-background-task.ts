import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { acknowledgeChatPush, readChatPush } from "@/lib/chat-delivery";
import { handleChatNotificationAction, isChatNotificationAction, type ChatActionResponse } from "@/lib/notification-chat-actions";
import { ensureAndroidNotificationChannel, registerNotificationCategories } from "@/lib/push-notifications";
import { supabase } from "@/lib/supabase";

const TASK_NAME = "junta2-notification-actions";

// En cada arranque, también en segundo plano: el registro del token se omite durante 12 h y no basta.
void ensureAndroidNotificationChannel();
void registerNotificationCategories();

/**
 * Android ejecuta esta tarea al recibir un push y al pulsar Responder o Marcar como leído con la app cerrada.
 * Debe definirse al cargar el bundle (index.js), antes de montar ninguna pantalla.
 * En iOS el sistema despierta la app y responde el listener normal.
 */
if (Platform.OS === "android") {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK_NAME, async ({ data, error }) => {
    if (error || !data) return;
    if (!("actionIdentifier" in data)) {
      const push = readChatPush(data);
      if (push) await acknowledgeChatPush(push.messageId).catch(() => false);
      return;
    }
    const response = data as unknown as ChatActionResponse;
    if (!isChatNotificationAction(response.actionIdentifier)) return;
    const session = await supabase.auth.getSession().catch(() => null);
    await handleChatNotificationAction(response, session?.data.session?.user.id ?? null);
  });
  void Notifications.registerTaskAsync(TASK_NAME).catch((cause) => {
    console.warn("[push] background task unavailable:", cause instanceof Error ? cause.message : cause);
  });
}
