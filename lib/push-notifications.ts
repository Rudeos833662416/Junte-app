import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { supabase } from "@/lib/supabase";

export const PUSH_CHANNEL_ID = "friend-activity-v4";
export const CHAT_PUSH_CHANNEL_ID = "direct-messages-v1";
const EAS_PROJECT_ID_FALLBACK = "a595b360-16d9-40e4-9df4-7a3630257f39";
const PUSH_DIAGNOSTIC_KEY = "junte-push-diagnostic-v1";
const PUSH_INSTALLATION_KEY = "junte-push-installation-id-v1";
const PUSH_LAST_REGISTER_KEY = "junte-push-last-register-v1";
const PUSH_REGISTER_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;
const PUSH_LOGOUT_WAIT_MS = 3000;
// Bloqueo compartido por toda la app: un intento automático por usuario y sesión.
let attemptedUserId: string | null = null;
let registrationInFlight: { userId: string; promise: Promise<string | null> } | null = null;
let registrationEpoch = 0;
let lastDeviceToken: string | null = null;
let activeChatId: string | null = null;
let activeStoryUserId: string | null = null;
let activeJunteId: string | null = null;
const handledNotificationResponses = new Set<string>();

export function claimNotificationResponseKey(key: string): boolean {
  if (handledNotificationResponses.has(key)) return false;
  handledNotificationResponses.add(key);
  if (handledNotificationResponses.size > 200) {
    const oldest = handledNotificationResponses.values().next().value;
    if (oldest) handledNotificationResponses.delete(oldest);
  }
  return true;
}

export function deterministicClientMessageId(requestIdentifier: string, actionIdentifier: string) {
  const seed = `${requestIdentifier}:${actionIdentifier}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  const a = hex(h);
  const b = hex(Math.imul(h, 33) ^ seed.length);
  return `${a.slice(0, 8)}-${a.slice(0, 4)}-4${b.slice(1, 4)}-8${a.slice(4, 7)}-${b}${a}`.slice(0, 36);
}

export function setActiveChatId(chatId: string | null) {
  activeChatId = chatId;
}

export function setActiveJunteId(junteId: string | null) {
  activeJunteId = junteId;
}

export function setActiveStoryUserId(userId: string | null) {
  activeStoryUserId = userId;
}

export async function dismissChatNotificationsForPeer(peerId: string | null | undefined) {
  if (!peerId || !canUseNativeNotifications()) return;
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    const matching = presented.filter((item) => {
      const data = (item.request.content.data ?? {}) as Record<string, unknown>;
      const candidates = [data.senderId, data.peerId, data.chatId, data.actorId, data.junteId];
      return candidates.some((value) => value != null && String(value) === peerId);
    });
    await Promise.all(
      matching.map((item) =>
        Notifications.dismissNotificationAsync(item.request.identifier).catch(() => undefined),
      ),
    );
    const remaining = Math.max(0, presented.length - matching.length);
    await Notifications.setBadgeCountAsync(remaining).catch(() => undefined);
  } catch (error) {
    console.warn("[push] dismissChatNotificationsForPeer:", error instanceof Error ? error.message : error);
  }
}

/**
 * getDevicePushTokenAsync vuelve a emitir el token al listener en Android.
 * Solo devuelve true si el token es distinto del último conocido.
 */
export function claimNewDeviceToken(token: unknown): boolean {
  if (typeof token !== "string" || !token || token === lastDeviceToken) return false;
  lastDeviceToken = token;
  return true;
}

export async function clearPushTokenForLogout() {
  if (Platform.OS === "web") return;
  // Invalida el registro en curso para que no vuelva a guardar el token tras borrarlo.
  registrationEpoch += 1;
  attemptedUserId = null;
  const pending = registrationInFlight?.promise;
  registrationInFlight = null;
  try {
    if (pending) {
      await Promise.race([
        pending.catch(() => null),
        new Promise((resolveWait) => setTimeout(resolveWait, PUSH_LOGOUT_WAIT_MS)),
      ]);
    }
    await AsyncStorage.removeItem(PUSH_LAST_REGISTER_KEY).catch(() => undefined);
    const installationId = await getPushInstallationId();
    const { error } = await supabase.from("push_tokens").delete().eq("installation_id", installationId);
    if (error) console.warn("[push] clearPushTokenForLogout:", error.message);
  } catch (error) {
    console.warn("[push] clearPushTokenForLogout failed:", error instanceof Error ? error.message : error);
  }
}

export type PushDiagnostic = {
  ok: boolean;
  stage: "permission" | "expo_token" | "auth" | "supabase" | "saved" | "native" | "action" | "reply";
  message: string;
  timestamp: string;
  platform: string;
};

export async function reportPushActionFailure(
  userId: string | null | undefined,
  action: string,
  message: string,
) {
  await savePushDiagnostic(userId, { ok: false, stage: "action", message: `${action}: ${message}` });
}

async function savePushDiagnostic(userId: string | null | undefined, diagnostic: Omit<PushDiagnostic, "timestamp" | "platform">) {
  try {
    await AsyncStorage.setItem(
      `${PUSH_DIAGNOSTIC_KEY}:${userId ?? "anonymous"}`,
      JSON.stringify({ ...diagnostic, timestamp: new Date().toISOString(), platform: Platform.OS }),
    );
  } catch (error) {
    console.warn("[push][diagnostic] could not persist diagnostic:", error instanceof Error ? error.message : error);
  }
}

function newInstallationId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `install-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function getPushInstallationId() {
  const secureValue = await SecureStore.getItemAsync(PUSH_INSTALLATION_KEY).catch(() => null);
  if (secureValue) return secureValue;
  const asyncValue = await AsyncStorage.getItem(PUSH_INSTALLATION_KEY).catch(() => null);
  const installationId = asyncValue || newInstallationId();
  await Promise.allSettled([
    SecureStore.setItemAsync(PUSH_INSTALLATION_KEY, installationId),
    AsyncStorage.setItem(PUSH_INSTALLATION_KEY, installationId),
  ]);
  return installationId;
}

export async function getPushRegistrationDiagnostic(userId?: string | null): Promise<PushDiagnostic | null> {
  try {
    const value = await AsyncStorage.getItem(`${PUSH_DIAGNOSTIC_KEY}:${userId ?? "anonymous"}`);
    return value ? (JSON.parse(value) as PushDiagnostic) : null;
  } catch {
    return null;
  }
}

const REACTION_ACTIONS = [
  { identifier: "REACTION_BEER", buttonTitle: "🍺" },
  { identifier: "REACTION_FIRE", buttonTitle: "🔥" },
  { identifier: "REACTION_CHEERS", buttonTitle: "🍻" },
  { identifier: "REACTION_HEART", buttonTitle: "❤️" },
];
const FRIEND_REQUEST_ACTIONS = [
  { identifier: "ACCEPT_FRIEND", buttonTitle: "Aceptar" },
  { identifier: "REJECT_FRIEND", buttonTitle: "Rechazar", options: { isDestructive: true } },
];
const CHAT_ACTIONS = [
  {
    identifier: "CHAT_REPLY",
    buttonTitle: "Responder",
    textInput: { submitButtonTitle: "Enviar", placeholder: "Escribe una respuesta…" },
  },
  {
    identifier: "CHAT_MARK_READ",
    buttonTitle: "Marcar como leído",
  },
];
const BRINDAR_ACTIONS = [
  { identifier: "BRINDAR_HEALTH", buttonTitle: "Salud 🍻" },
  { identifier: "BRINDAR_ON_WAY", buttonTitle: "Voy en camino 🚗" },
];

export function canUseNativeNotifications() {
  return Platform.OS !== "web" && Device.isDevice;
}

export function setupNotificationHandler() {
  if (!canUseNativeNotifications()) return;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const data = notification.request.content.data as { screen?: string; senderId?: string; chatId?: string; storyUserId?: string; junteId?: string };
        const incomingChatId = data.chatId ?? data.senderId;
        const isActiveChat = data.screen === "chat" && Boolean(incomingChatId && incomingChatId === activeChatId);
        const isActiveStory = data.screen === "stories" && Boolean(data.storyUserId && data.storyUserId === activeStoryUserId);
        const isActiveJunte = data.screen === "junte" && Boolean(data.junteId && data.junteId === activeJunteId);
        return {
        shouldShowBanner: !isActiveChat && !isActiveStory && !isActiveJunte,
        shouldShowList: !isActiveChat && !isActiveStory && !isActiveJunte,
        shouldPlaySound: !isActiveChat && !isActiveStory && !isActiveJunte,
        shouldSetBadge: !isActiveChat && !isActiveStory && !isActiveJunte,
        };
      },
    });
  } catch (error) {
    console.warn("[push] Notification handler unavailable:", error instanceof Error ? error.message : error);
  }
}

export async function ensureAndroidNotificationChannel() {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
      name: "Notificación de amigos",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 120, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
    });
    await Notifications.setNotificationChannelAsync(CHAT_PUSH_CHANNEL_ID, {
      name: "Mensajes directos",
      description: "Mensajes nuevos de tus conversaciones",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 120, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      enableVibrate: true,
      enableLights: true,
    });
  } catch (error) {
    console.warn("[push] Android channel unavailable:", error instanceof Error ? error.message : error);
  }
}

async function safeSetNotificationCategory(identifier: string, actions: Notifications.NotificationAction[]) {
  if (!actions.length) return;
  try {
    await Notifications.setNotificationCategoryAsync(identifier, actions);
  } catch (error) {
    console.warn(`[push] Category ${identifier} unavailable:`, error instanceof Error ? error.message : error);
  }
}

async function registerCategories() {
  if (!canUseNativeNotifications()) return;
  await safeSetNotificationCategory("FRIEND_ACTIVITY", REACTION_ACTIONS.map((action) => ({
    identifier: action.identifier,
    buttonTitle: action.buttonTitle,
    options: { opensAppToForeground: true },
  })));
  await safeSetNotificationCategory(
    "FRIEND_REQUEST",
    FRIEND_REQUEST_ACTIONS.map((action) => ({
      identifier: action.identifier,
      buttonTitle: action.buttonTitle,
      options: { opensAppToForeground: true, ...action.options },
    })),
  );
  const chatCategory = CHAT_ACTIONS.map((action) => ({
    identifier: action.identifier,
    buttonTitle: action.buttonTitle,
    textInput: action.textInput,
    options: { opensAppToForeground: false },
  }));
  await safeSetNotificationCategory("CHAT_MESSAGE", chatCategory);
  await safeSetNotificationCategory("CHAT_MESSAGE_V2", chatCategory);
  await safeSetNotificationCategory(
    "BRINDAR_ACTIVITY",
    BRINDAR_ACTIONS.map((action) => ({
      identifier: action.identifier,
      buttonTitle: action.buttonTitle,
      options: { opensAppToForeground: false },
    })),
  );
}

/** Solicita permiso, obtiene token Expo/FCM y lo guarda en public.push_tokens. */
export async function registerForPushNotificationsAsync(userId?: string | null, epoch = registrationEpoch) {
  if (!canUseNativeNotifications()) {
    await savePushDiagnostic(userId, { ok: false, stage: "native", message: "Las notificaciones push requieren un dispositivo físico y una build nativa." });
    console.log("[push] Simulator/web — push nativo no disponible");
    return null;
  }

  let stage: PushDiagnostic["stage"] = "permission";
  try {
    await ensureAndroidNotificationChannel();
    await registerCategories();
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== "granted") {
      await savePushDiagnostic(userId, { ok: false, stage: "permission", message: `Android no concedió el permiso de notificaciones: ${finalStatus}.` });
      console.warn("[push] Permission not granted:", finalStatus);
      return null;
    }

    stage = "expo_token";
    const projectId =
      Constants.easConfig?.projectId ??
      Constants.expoConfig?.extra?.eas?.projectId ??
      process.env.EXPO_PUBLIC_EAS_PROJECT_ID ??
      EAS_PROJECT_ID_FALLBACK;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    if (!token) {
      await savePushDiagnostic(userId, { ok: false, stage, message: `Expo no devolvió token para el proyecto ${projectId}.` });
      return null;
    }

    let fcmToken: string | null = null;
    try {
      const deviceToken = await Notifications.getDevicePushTokenAsync();
      if (typeof deviceToken?.data === "string") {
        fcmToken = deviceToken.data;
        lastDeviceToken = deviceToken.data;
      }
    } catch (error) {
      console.warn("[push] FCM device token unavailable:", error instanceof Error ? error.message : error);
    }

    let uid = userId ?? null;
    if (!uid) uid = (await supabase.auth.getSession()).data.session?.user?.id ?? null;
    if (!uid) {
      await savePushDiagnostic(userId, { ok: false, stage: "auth", message: "No hay una sesión autenticada para asociar el token al usuario." });
      return token;
    }

    const installationId = await getPushInstallationId();
    const platform = Platform.OS === "ios" ? "ios" : "android";
    if (epoch !== registrationEpoch) return null;
    stage = "supabase";
    const { error } = await supabase.rpc("upsert_push_token", {
      p_installation_id: installationId,
      p_expo_push_token: token,
      p_fcm_token: fcmToken ?? undefined,
      p_platform: platform,
    });
    if (error) throw new Error(error.message);
    await savePushDiagnostic(uid, { ok: true, stage: "saved", message: `Token guardado correctamente en Supabase (${platform}).` });
    console.log("[push] Token saved", platform, "fcm=", Boolean(fcmToken));
    return token;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await savePushDiagnostic(userId, { ok: false, stage, message: `Falló ${stage}: ${message}` });
    console.warn("[push] Registration error at", stage, message);
    return null;
  }
}

async function wasRegisteredRecently(userId: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(PUSH_LAST_REGISTER_KEY);
    if (!raw) return false;
    // Una sola marca por dispositivo: si otra cuenta lo registró después, ya no vale.
    const last = JSON.parse(raw) as { userId?: string; at?: number };
    return last.userId === userId && Date.now() - Number(last.at) < PUSH_REGISTER_MIN_INTERVAL_MS;
  } catch {
    return false;
  }
}

async function runPushRegistration(userId: string, force: boolean): Promise<string | null> {
  const epoch = registrationEpoch;
  if (!force && (await wasRegisteredRecently(userId))) return null;
  const token = await registerForPushNotificationsAsync(userId, epoch);
  if (!token) return null;
  const diag = await getPushRegistrationDiagnostic(userId);
  if (epoch === registrationEpoch && diag?.ok && diag.stage === "saved") {
    await AsyncStorage.setItem(PUSH_LAST_REGISTER_KEY, JSON.stringify({ userId, at: Date.now() })).catch(() => undefined);
  }
  return token;
}

/**
 * Registra el dispositivo una sola vez por usuario y sesión, aunque falle.
 * `force` es solo para acciones manuales o un token realmente nuevo.
 */
export function registerPushNotifications(userId: string, options?: { force?: boolean }): Promise<string | null> {
  const force = options?.force ?? false;
  if (!userId) return Promise.resolve(null);
  if (registrationInFlight?.userId === userId) {
    const current = registrationInFlight.promise;
    // El intento automático puede omitirse por la marca de 12 h; uno manual no.
    const epoch = registrationEpoch;
    return force
      ? current.then((token) => token ?? (epoch === registrationEpoch ? registerPushNotificationsNow(userId) : null))
      : current;
  }
  if (!force && attemptedUserId === userId) return Promise.resolve(null);
  return registerPushNotificationsNow(userId, force);
}

function registerPushNotificationsNow(userId: string, force = true): Promise<string | null> {
  if (registrationInFlight?.userId === userId) return registrationInFlight.promise;
  attemptedUserId = userId;
  const promise = runPushRegistration(userId, force).finally(() => {
    if (registrationInFlight?.promise === promise) registrationInFlight = null;
  });
  registrationInFlight = { userId, promise };
  return promise;
}

export async function registerNotificationCategories() {
  try {
    await registerCategories();
  } catch (error) {
    console.warn("[push] Categories error:", error instanceof Error ? error.message : error);
  }
}

export async function saveNotificationReaction(activityId: string, reaction: string, userId: string) {
  const { error } = await supabase.from("activities").update({ reaction, reaction_emoji: reaction }).eq("id", activityId).eq("recipient_id", userId);
  if (error) console.warn("Could not save notification reaction:", error.message);
}

export async function respondToFriendRequest(friendshipId: string, status: "accepted" | "rejected", userId: string) {
  const id = Number(friendshipId);
  if (!Number.isFinite(id)) return;
  const query = status === "rejected"
    ? supabase.from("friendships").delete().eq("id", id).eq("friend_id", userId).eq("status", "pending")
    : supabase.from("friendships").update({ status }).eq("id", id).eq("friend_id", userId).eq("status", "pending");
  const { error } = await query;
  if (error) console.warn("Could not respond to friend request:", error.message);
}

function newClientMessageId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function sendDirectMessage(senderId: string, recipientId: string, body: string, clientMessageId?: string) {
  const cid = clientMessageId || newClientMessageId();
  const { data, error } = await supabase
    .from("direct_messages")
    .insert({
      sender_id: senderId,
      recipient_id: recipientId,
      body,
      client_message_id: cid,
    })
    .select("id, sender_id, recipient_id, body, created_at, read_at, client_message_id")
    .maybeSingle();
  if (error && error.code !== "23505") {
    console.warn("Could not send notification reply:", error.message);
    await savePushDiagnostic(senderId, { ok: false, stage: "reply", message: `sendDirectMessage: ${error.message}` });
  }
  return {
    error: error && error.code !== "23505" ? error : null,
    data: data ?? null,
    clientMessageId: cid,
  };
}

export async function invokeNotificationAction(params: {
  actionToken?: string | null;
  action: "reply" | "mark_read" | "friend_accept" | "friend_reject" | "brindar_reply";
  body?: string;
  clientMessageId?: string;
  userId?: string | null;
}) {
  if (!params.actionToken) return { ok: false as const, reason: "no_token" as const };
  const clientMessageId = params.clientMessageId ?? newClientMessageId();
  const { data, error } = await supabase.functions.invoke("notification-action", {
    body: {
      actionToken: params.actionToken,
      action: params.action,
      body: params.body ?? "",
      clientMessageId,
    },
  });
  if (error) {
    console.warn("notification-action failed:", error.message);
    await savePushDiagnostic(params.userId, { ok: false, stage: "action", message: `${params.action}: ${error.message}` });
    return { ok: false as const, reason: "invoke_error" as const, error, clientMessageId };
  }
  return { ok: true as const, data, clientMessageId };
}

export function quickBrindarMessage(identifier: string) {
  if (identifier === "BRINDAR_HEALTH") return "Salud 🍻";
  if (identifier === "BRINDAR_ON_WAY") return "Voy en camino 🚗";
  return null;
}

export function reactionFromNotificationAction(identifier: string) {
  return ({
    REACTION_BEER: "🍺",
    REACTION_FIRE: "🔥",
    REACTION_CHEERS: "🍻",
    REACTION_HEART: "❤️",
  } as Record<string, string>)[identifier] ?? null;
}

export async function applyLocalOutboundChatMessage(params: {
  userId: string;
  peerId: string;
  body: string;
  clientMessageId: string;
  messageId?: string | null;
  createdAt?: string | null;
}) {
  try {
    const { hydrateChatStore, getCachedMessagesSync, setCachedConversation, mergeCachedMessage, getCachedInbox, setCachedInbox } =
      await import("@/lib/chat-store");
    const { upsertInboxConversation } = await import("@/lib/chat-inbox");
    await hydrateChatStore(params.userId);
    const created_at = params.createdAt ?? new Date().toISOString();
    const message = {
      id: params.messageId || params.clientMessageId,
      sender_id: params.userId,
      recipient_id: params.peerId,
      body: params.body,
      created_at,
      read_at: null as string | null,
      client_message_id: params.clientMessageId,
      pending: !params.messageId,
    };
    setCachedConversation(params.peerId, mergeCachedMessage(getCachedMessagesSync(params.peerId), message));
    setCachedInbox(
      upsertInboxConversation(
        getCachedInbox(),
        {
          id: message.id,
          sender_id: params.userId,
          recipient_id: params.peerId,
          body: params.body,
          created_at,
          read_at: null,
        },
        params.userId,
      ),
    );
  } catch (error) {
    console.warn("[push] applyLocalOutboundChatMessage:", error instanceof Error ? error.message : error);
  }
}

export async function applyLocalMarkChatRead(userId: string, peerId: string) {
  try {
    const { hydrateChatStore, markInboxConversationRead } = await import("@/lib/chat-store");
    await hydrateChatStore(userId);
    markInboxConversationRead(peerId);
  } catch (error) {
    console.warn("[push] applyLocalMarkChatRead:", error instanceof Error ? error.message : error);
  }
}
