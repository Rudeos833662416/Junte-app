import "@/global.css";
import { useChatDeliveryReceipts } from "@/lib/chat-delivery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import "@/lib/_core/nativewind-pressable";
import { ThemeProvider } from "@/lib/theme-provider";
import { AppRefreshProvider } from "@/lib/app-refresh";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import type { EdgeInsets, Metrics, Rect } from "react-native-safe-area-context";

import { trpc, createTRPCClient } from "@/lib/trpc";
import { initManusRuntime, subscribeSafeAreaInsets } from "@/lib/_core/manus-runtime";
import {
  reactionFromNotificationAction,
  claimNewDeviceToken,
  registerPushNotifications,
  setupNotificationHandler,
  saveNotificationReaction,
  respondToFriendRequest,
  sendDirectMessage,
  quickBrindarMessage,
  invokeNotificationAction,
  claimNotificationResponseKey,
  deterministicClientMessageId,
  applyLocalOutboundChatMessage,
  applyLocalMarkChatRead,
  reportPushActionFailure,
} from "@/lib/push-notifications";
import { PermissionsOnboarding } from "@/components/permissions-onboarding";
import { OfflineBanner } from "@/components/offline-banner";
import { StoryUploadQueueProvider } from "@/lib/story-upload-queue";
import { notificationResponseKey, routeForNotification } from "@/lib/notification-routing";
import { setCachedConversation, type CachedChatMessage } from "@/lib/chat-store";
import { supabase } from "@/lib/supabase";
import * as SplashScreen from "expo-splash-screen";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const DEFAULT_WEB_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const DEFAULT_WEB_FRAME: Rect = { x: 0, y: 0, width: 0, height: 0 };

export const unstable_settings = {
  anchor: "(tabs)",
};

type StartupBoundaryState = { error: Error | null };

class StartupErrorBoundary extends Component<{ children: ReactNode }, StartupBoundaryState> {
  state: StartupBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): StartupBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[startup] Error al abrir Junta2:", error.message, info.componentStack);
    void SplashScreen.hideAsync().catch(() => undefined);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-background px-6">
        <Text className="text-center text-xl font-bold text-foreground">No se pudo abrir Junta2</Text>
        <Text className="text-center text-sm leading-5 text-muted">
          Ocurrió un error al cargar tu sesión. Pulsa reintentar; si continúa, cierra y abre la app nuevamente.
        </Text>
        <Text selectable className="text-center text-xs text-muted">
          {this.state.error.message || "Error sin mensaje"}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reintentar abrir Junta2"
          onPress={() => this.setState({ error: null })}
          style={{ minHeight: 48, minWidth: 160, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: "#FF5A00" }}
        >
          <Text style={{ color: "#17130F", fontWeight: "800" }}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }
}

async function prefetchNotificationChat(peerId: string, userId: string) {
  const { data, error } = await supabase
    .from("direct_messages")
    .select("id, sender_id, recipient_id, body, created_at, read_at, client_message_id, story_id, kind, audio_path, duration_ms, reply_to_message_id")
    .or(`and(sender_id.eq.${userId},recipient_id.eq.${peerId}),and(sender_id.eq.${peerId},recipient_id.eq.${userId})`)
    .order("created_at", { ascending: false })
    .limit(100);
  if (!error && data) setCachedConversation(peerId, data as CachedChatMessage[]);
}

export default function RootLayout() {
  const initialInsets = initialWindowMetrics?.insets ?? DEFAULT_WEB_INSETS;
  const initialFrame = initialWindowMetrics?.frame ?? DEFAULT_WEB_FRAME;

  const [insets, setInsets] = useState<EdgeInsets>(initialInsets);
  const [frame, setFrame] = useState<Rect>(initialFrame);

  useEffect(() => {
    initManusRuntime();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") setupNotificationHandler();
  }, []);

  const handleSafeAreaUpdate = useCallback((metrics: Metrics) => {
    setInsets(metrics.insets);
    setFrame(metrics.frame);
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const unsubscribe = subscribeSafeAreaInsets(handleSafeAreaUpdate);
    return () => unsubscribe();
  }, [handleSafeAreaUpdate]);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );
  const [trpcClient] = useState(() => createTRPCClient());

  const providerInitialMetrics = useMemo(() => {
    const metrics = initialWindowMetrics ?? { insets: initialInsets, frame: initialFrame };
    return {
      ...metrics,
      insets: {
        ...metrics.insets,
        top: Math.max(metrics.insets.top, 16),
        bottom: Math.max(metrics.insets.bottom, 12),
      },
    };
  }, [initialInsets, initialFrame]);

  const content = (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <trpc.Provider client={trpcClient} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <AppRefreshProvider>
            <StartupErrorBoundary>
              <AuthGate />
            </StartupErrorBoundary>
            <StatusBar style="auto" />
          </AppRefreshProvider>
        </QueryClientProvider>
      </trpc.Provider>
    </GestureHandlerRootView>
  );

  const shouldOverrideSafeArea = Platform.OS === "web";

  if (shouldOverrideSafeArea) {
    return (
      <ThemeProvider>
        <SafeAreaProvider initialMetrics={providerInitialMetrics}>
          <SafeAreaFrameContext.Provider value={frame}>
            <SafeAreaInsetsContext.Provider value={insets}>
              {content}
            </SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        </SafeAreaProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <SafeAreaProvider initialMetrics={providerInitialMetrics}>{content}</SafeAreaProvider>
    </ThemeProvider>
  );
}

function AuthGate() {
  const { user, loading, sessionNetworkError } = useAuth();
  useChatDeliveryReceipts(user?.id);
  const router = useRouter();
  const segments = useSegments();
  const colors = useColors();
  const firstSegment = segments[0] as string | undefined;
  const isAuthRoute = firstSegment === "login" || firstSegment === "oauth" || firstSegment === "auth";

  useEffect(() => {
    if (loading) return;
    const fallback = setTimeout(() => void SplashScreen.hideAsync().catch(() => undefined), 4000);
    void SplashScreen.hideAsync().catch(() => undefined);
    return () => clearTimeout(fallback);
  }, [loading]);

  useEffect(() => {
    if (loading) return;
    if (!user && !isAuthRoute) {
      if (sessionNetworkError) return;
      router.replace("/login" as never);
      return;
    }
    if (user && firstSegment === "login") {
      router.replace("/(tabs)");
    }
  }, [firstSegment, isAuthRoute, loading, router, sessionNetworkError, user]);

  const userId = user?.id;
  const pushAttemptedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!userId) {
      pushAttemptedForRef.current = null;
      return;
    }
    if (Platform.OS === "web") return;
    let disposed = false;
    let responseSubscription: { remove: () => void } | null = null;
    let tokenSubscription: { remove: () => void } | null = null;

    const registerPush = () => {
      if (disposed || pushAttemptedForRef.current === userId) return;
      pushAttemptedForRef.current = userId;
      void registerPushNotifications(userId).catch((error) => {
        if (!disposed) console.warn("Push notifications unavailable:", error);
      });
    };
    const registrationTimer = setTimeout(registerPush, 1500);

    void import("expo-notifications").then((Notifications) => {
      if (disposed) return;
      const handleNotificationResponse = (response: import("expo-notifications").NotificationResponse) => {
        const data = response.notification.request.content.data as {
          activityId?: string;
          friendshipId?: string;
          senderId?: string;
          chatId?: string;
          directMessageId?: string;
          postId?: string;
          storyId?: string;
          storyUserId?: string;
          screen?: string;
          actionToken?: string;
        };
        const responseKey = notificationResponseKey(response);
        if (!claimNotificationResponseKey(responseKey)) return;
        const actionToken = data.actionToken;
        const reaction = reactionFromNotificationAction(response.actionIdentifier);
        if (data.activityId && reaction) void saveNotificationReaction(data.activityId, reaction, userId);

        if (response.actionIdentifier === "ACCEPT_FRIEND" || response.actionIdentifier === "REJECT_FRIEND") {
          void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
        }

        if (response.actionIdentifier === "CHAT_MARK_READ") {
          const peerId = data.senderId || data.chatId;
          if (peerId) void applyLocalMarkChatRead(userId, peerId);
          void (async () => {
            const edge = await invokeNotificationAction({ actionToken, action: "mark_read", userId });
            if (!edge.ok) await reportPushActionFailure(userId, "mark_read", edge.reason ?? "failed");
          })();
          void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
          return;
        }

        if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
          const route = routeForNotification(data);
          if (route && data.senderId && (data.screen === "chat" || data.directMessageId)) {
            void prefetchNotificationChat(data.senderId, userId).finally(() => router.push(route as never));
          } else if (route) router.push(route as never);
          return;
        }

        if (response.actionIdentifier === "ACCEPT_FRIEND") {
          void (async () => {
            const edge = await invokeNotificationAction({ actionToken, action: "friend_accept" });
            if (!edge.ok && data.friendshipId) {
              await respondToFriendRequest(data.friendshipId, "accepted", userId);
            }
          })();
        }
        if (response.actionIdentifier === "REJECT_FRIEND") {
          void (async () => {
            const edge = await invokeNotificationAction({ actionToken, action: "friend_reject" });
            if (!edge.ok && data.friendshipId) {
              await respondToFriendRequest(data.friendshipId, "rejected", userId);
            }
          })();
        }

        if (response.actionIdentifier === "CHAT_REPLY" && response.userText?.trim() && data.senderId) {
          const body = response.userText.trim();
          void (async () => {
            const peerId = data.senderId!;
            const clientMessageId = deterministicClientMessageId(
              response.notification.request.identifier,
              response.actionIdentifier,
            );
            await applyLocalOutboundChatMessage({ userId, peerId, body, clientMessageId });
            const edge = await invokeNotificationAction({
              actionToken,
              action: "reply",
              body,
              clientMessageId,
              userId,
            });
            const fallback = !edge.ok ? await sendDirectMessage(userId, peerId, body, clientMessageId) : null;
            if (fallback?.error) {
              await reportPushActionFailure(userId, "CHAT_REPLY", fallback.error.message ?? "send failed");
              return;
            }
            if (fallback?.data) {
              await applyLocalOutboundChatMessage({
                userId,
                peerId,
                body,
                clientMessageId,
                messageId: fallback.data.id,
                createdAt: fallback.data.created_at,
              });
            }
            await prefetchNotificationChat(peerId, userId);
            await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
          })();
        }

        const quickMessage = quickBrindarMessage(response.actionIdentifier);
        if (data.senderId && quickMessage) {
          void (async () => {
            const peerId = data.senderId!;
            const clientMessageId = deterministicClientMessageId(
              response.notification.request.identifier,
              response.actionIdentifier,
            );
            await applyLocalOutboundChatMessage({ userId, peerId, body: quickMessage, clientMessageId });
            const edge = await invokeNotificationAction({
              actionToken,
              action: "brindar_reply",
              body: quickMessage,
              clientMessageId,
              userId,
            });
            const fallback = !edge.ok ? await sendDirectMessage(userId, peerId, quickMessage, clientMessageId) : null;
            if (fallback?.error) {
              await reportPushActionFailure(userId, "brindar_reply", fallback.error.message ?? "send failed");
              return;
            }
            if (fallback?.data) {
              await applyLocalOutboundChatMessage({
                userId,
                peerId,
                body: quickMessage,
                clientMessageId,
                messageId: fallback.data.id,
                createdAt: fallback.data.created_at,
              });
            }
            await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
          })();
        }
      };
      responseSubscription = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
      void Notifications.getLastNotificationResponseAsync().then((response) => {
        if (!disposed && response) handleNotificationResponse(response);
      });
      if (typeof Notifications.addPushTokenListener === "function") {
        tokenSubscription = Notifications.addPushTokenListener((deviceToken) => {
          // Registrar vuelve a emitir el mismo token: sin este filtro es un bucle infinito.
          if (disposed || !claimNewDeviceToken(deviceToken.data)) return;
          void registerPushNotifications(userId, { force: true }).catch(() => undefined);
        });
      }
    }).catch(() => undefined);

    return () => {
      disposed = true;
      clearTimeout(registrationTimer);
      responseSubscription?.remove();
      tokenSubscription?.remove();
    };
  }, [router, userId]);

  if (loading) {
    if (Platform.OS !== "web") return null;
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background">
        <ActivityIndicator size="large" />
        <Text className="text-sm text-muted">Comprobando tu sesi\u00f3n\u2026</Text>
      </View>
    );
  }

  return (
    <StoryUploadQueueProvider>
      <>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background }, animation: Platform.OS === "android" ? "fade_from_bottom" : "default" }}>
          <Stack.Screen name="login" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="oauth/callback" />
          <Stack.Screen name="auth/callback" />
          <Stack.Screen
            name="chat/[id]"
            options={{
              animation: Platform.OS === "android" ? "fade" : "default",
              headerShown: false,
              contentStyle: { backgroundColor: colors.background },
              freezeOnBlur: true,
            }}
          />
        </Stack>
        {user ? <PermissionsOnboarding /> : null}
        <OfflineBanner />
      </>
    </StoryUploadQueueProvider>
  );
}
