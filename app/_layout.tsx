import "@/global.css";
import { useChatDeliveryReceipts } from "@/lib/chat-delivery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useAuth } from "@/hooks/use-auth";
import { useJunteOutbox, usePendingJunteInvite } from "@/hooks/use-juntes";
import { useColors } from "@/hooks/use-colors";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { KeyboardRoot } from "@/components/keyboard-root";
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
  invokeNotificationAction,
  claimNotificationResponseKey,
} from "@/lib/push-notifications";
import { PermissionsOnboarding } from "@/components/permissions-onboarding";
import { OfflineBanner } from "@/components/offline-banner";
import { StoryUploadQueueProvider } from "@/lib/story-upload-queue";
import { notificationResponseKey, routeForNotification } from "@/lib/notification-routing";
import { handleChatNotificationAction, isChatNotificationAction, prefetchNotificationChat } from "@/lib/notification-chat-actions";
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
      <KeyboardProvider>
        <KeyboardRoot>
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
        </KeyboardRoot>
      </KeyboardProvider>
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
  useJunteOutbox(user?.id);
  usePendingJunteInvite(user?.id);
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

  // Fondo de la ventana nativa: es lo que asoma si el teclado o la pantalla dividida la redimensionan.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
  }, [colors.background]);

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
          junteId?: string;
          activityType?: string;
          screen?: string;
          actionToken?: string;
        };
        // Responder / marcar leído: misma lógica que la tarea con la app cerrada (reclama su propia clave).
        if (isChatNotificationAction(response.actionIdentifier)) {
          void handleChatNotificationAction(response, userId);
          return;
        }
        const responseKey = notificationResponseKey(response);
        if (!claimNotificationResponseKey(responseKey)) return;
        const actionToken = data.actionToken;
        const reaction = reactionFromNotificationAction(response.actionIdentifier);
        if (data.activityId && reaction) void saveNotificationReaction(data.activityId, reaction, userId);

        if (response.actionIdentifier === "ACCEPT_FRIEND" || response.actionIdentifier === "REJECT_FRIEND") {
          void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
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
