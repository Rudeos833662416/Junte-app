import { Tabs, usePathname, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dimensions, Modal, PanResponder, Platform, Pressable, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HapticTab } from "@/components/haptic-tab";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { useAppRefresh } from "@/lib/app-refresh";

function UnreadBadge() {
  const { user } = useAuth({ autoFetch: true });
  const { revision } = useAppRefresh();
  const [hasUnread, setHasUnread] = useState(false);

  const checkUnread = useCallback(async (userId: string, disposedRef: { current: boolean }) => {
    const { count } = await supabase
      .from("activities")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .is("read_at", null);
    if (!disposedRef.current) setHasUnread((count ?? 0) > 0);
  }, []);

  useEffect(() => {
    const userId = user?.id;
    if (!userId) return;

    const disposed = { current: false };

    void checkUnread(userId, disposed);

    // Tab icons can be mounted more than once while Expo Router reconciles the tab bar.
    // A unique topic prevents a still-closing previous channel from being reused.
    const channel = supabase.channel(`badge-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "activities", filter: `recipient_id=eq.${userId}` },
      () => void checkUnread(userId, disposed),
    );
    void channel.subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        if (!disposed) setHasUnread(false);
      }
    });

    return () => {
      disposed.current = true;
      void supabase.removeChannel(channel);
    };
  }, [checkUnread, user?.id]);

  useEffect(() => {
    if (user?.id) void checkUnread(user.id, { current: false });
  }, [checkUnread, revision, user?.id]);

  if (!hasUnread) return null;
  return (
    <View className="absolute -top-1 -right-2 h-3.5 w-3.5 rounded-full border-2 border-background bg-error" />
  );
}

function LocationConsentPrompt() {
  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const { refreshNow } = useAppRefresh();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!user || Platform.OS === "web") return;
    const key = `skynight-location-consent:${user.id}`;
    void AsyncStorage.getItem(key).then((value) => {
      if (!value) setVisible(true);
    });
  }, [user]);

  const decide = async (requestPermission: boolean) => {
    if (!user) return;
    if (requestPermission) await Location.requestForegroundPermissionsAsync();
    await AsyncStorage.setItem(`skynight-location-consent:${user.id}`, requestPermission ? "accepted" : "declined");
    setVisible(false);
    refreshNow();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => void decide(false)}>
      <View className="flex-1 justify-end bg-black/45">
        <View className="rounded-t-3xl p-6" style={{ backgroundColor: colors.background }}>
          <View className="mb-4 h-1.5 w-12 self-center rounded-full" style={{ backgroundColor: colors.border }} />
          <Text className="text-2xl font-bold text-foreground">Tu ubicación, bajo tu control</Text>
          <Text className="mt-3 text-base leading-6 text-muted">
            Junta2 usa tu ubicación mientras activas el mapa o el descubrimiento cercano para mostrar tu posición aproximada y encontrar personas que también eligieron aparecer.
          </Text>
          <Text className="mt-3 text-sm leading-5 text-muted">
            No mostramos tu dirección exacta. Puedes cambiar esta decisión desde Perfil o desde los ajustes del dispositivo.
          </Text>
          <Pressable onPress={() => void decide(true)} style={({ pressed }) => ({ marginTop: 22, minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: colors.primary, opacity: pressed ? 0.82 : 1 })}>
            <Text className="font-bold text-background">Permitir ubicación</Text>
          </Pressable>
          <Pressable onPress={() => void decide(false)} style={({ pressed }) => ({ marginTop: 10, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.55 : 1 })}>
            <Text className="font-semibold" style={{ color: colors.primary }}>Ahora no</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export default function TabLayout() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const router = useRouter();
  const bottomPadding = Platform.OS === "web" ? 12 : Math.max(insets.bottom, 8);
  const tabBarHeight = 56 + bottomPadding;
  const swipeRoutes = ["/(tabs)", "/(tabs)/friends", "/(tabs)/map", "/(tabs)/activity", "/(tabs)/events", "/(tabs)/profile"] as const;
  const currentTabIndex = Math.max(0, swipeRoutes.findIndex((route) => pathname === route || (route === "/(tabs)" && pathname === "/")));
  const currentTabIndexRef = useRef(currentTabIndex);
  currentTabIndexRef.current = currentTabIndex;
  const swipeResponder = useRef(
    PanResponder.create({
      // Solo desde los BORDES: el centro queda libre para el círculo de trago y carruseles.
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gesture) => {
        const width = Dimensions.get("window").width;
        const edge = Math.max(28, width * 0.06);
        const fromEdge = gesture.x0 <= edge || gesture.x0 >= width - edge;
        if (!fromEdge) return false;
        return Math.abs(gesture.dx) > 28 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5;
      },
      onPanResponderRelease: (_, gesture) => {
        const width = Dimensions.get("window").width;
        if (Math.abs(gesture.dx) < Math.max(64, width * 0.16)) return;
        const nextIndex = currentTabIndexRef.current + (gesture.dx < 0 ? 1 : -1);
        const nextRoute = swipeRoutes[nextIndex];
        if (nextRoute) router.replace(nextRoute);
      },
    }),
  ).current;

  return (
    <View style={{ flex: 1 }} {...swipeResponder.panHandlers}>
      <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        headerShown: false,
        lazy: true,
        freezeOnBlur: true,
        tabBarButton: HapticTab,
        tabBarStyle: {
          paddingTop: 7,
          paddingBottom: bottomPadding,
          height: tabBarHeight,
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          elevation: 12,
          shadowColor: colors.abyss,
          shadowOpacity: 0.18,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: -4 },
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Inicio",
          tabBarIcon: ({ color }) => <IconSymbol size={28} name="house.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="friends"
        options={{
          title: "Amigos",
          tabBarIcon: ({ color }) => <IconSymbol size={28} name="person.2.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: "Mapa",
          tabBarIcon: ({ color }) => <IconSymbol size={28} name="map.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="activity"
        options={{
          title: "Actividad",
          tabBarIcon: ({ color }) => (
            <View>
              <IconSymbol size={28} name="bell.fill" color={color} />
              <UnreadBadge />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="events"
        options={{
          title: "Eventos",
          tabBarIcon: ({ color }) => <IconSymbol size={28} name="calendar" color={color} />,
        }}
      />
      <Tabs.Screen
        name="stories"
        options={{ href: null }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Perfil",
          tabBarIcon: ({ color }) => <IconSymbol size={28} name="person.fill" color={color} />,
        }}
      />
      </Tabs>
      <LocationConsentPrompt />
    </View>
  );
}
