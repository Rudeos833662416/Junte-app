import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { handleChatNotificationAction, isChatNotificationAction, type ChatActionResponse } from "@/lib/notification-chat-actions";
import { supabase } from "@/lib/supabase";

const TASK_NAME = "junta2-notification-actions";

/**
 * Android ejecuta esta tarea al pulsar Responder o Marcar como leído con la app cerrada.
 * Debe definirse al cargar el bundle (index.js), antes de montar ninguna pantalla.
 * En iOS el sistema despierta la app y responde el listener normal.
 */
if (Platform.OS === "android") {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK_NAME, async ({ data, error }) => {
    if (error || !data || !("actionIdentifier" in data)) return;
    const response = data as unknown as ChatActionResponse;
    if (!isChatNotificationAction(response.actionIdentifier)) return;
    const session = await supabase.auth.getSession().catch(() => null);
    await handleChatNotificationAction(response, session?.data.session?.user.id ?? null);
  });
  void Notifications.registerTaskAsync(TASK_NAME).catch((cause) => {
    console.warn("[push] background task unavailable:", cause instanceof Error ? cause.message : cause);
  });
}
