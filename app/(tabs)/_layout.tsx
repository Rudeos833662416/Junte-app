import { Tabs, usePathname, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dimensions, Modal, PanResponder, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HapticTab } from "@/components/haptic-tab";
import Ionicons from "@expo/vector-icons/Ionicons";
import { TicketStarIcon } from "@/components/ticket-star-icon";
import { floatingTabBar } from "@/lib/tab-bar";
import { useThemeContext } from "@/lib/theme-provider";
import { useColors } from "@/hooks/use-colors";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { useAppRefresh } from "@/lib/app-refresh";
import { ActivityUnreadBadge } from "@/components/activity-unread-badge";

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
  const { width } = useWindowDimensions();
  const { colorScheme } = useThemeContext();
  const bar = floatingTabBar(width, insets.bottom);
  const swipeRoutes = ["/(tabs)", "/(tabs)/friends", "/(tabs)/map", "/(tabs)/inbox", "/(tabs)/events"] as const;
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
        tabBarActiveTintColor: colors.foreground,
        tabBarInactiveTintColor: colors.foreground,
        headerShown: false,
        lazy: true,
        freezeOnBlur: true,
        tabBarButton: HapticTab,
        tabBarHideOnKeyboard: true,
        // La barra flota; las demás pantallas reservan su altura para no quedar tapadas.
        sceneStyle: { paddingBottom: bar.space, backgroundColor: colors.background },
        tabBarStyle: {
          position: "absolute",
          marginHorizontal: bar.side,
          bottom: bar.bottom,
          height: bar.height,
          paddingTop: 5,
          paddingBottom: 5,
          borderRadius: bar.height / 2,
          borderTopWidth: 0,
          backgroundColor: colorScheme === "light" ? colors.surface : "#0D0D0D",
          elevation: 12,
          shadowColor: "#000",
          shadowOpacity: 0.25,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Inicio",
          // En Inicio el mapa de fondo pasa por detrás de la barra.
          sceneStyle: { paddingBottom: 0 },
          tabBarIcon: ({ color }) => <Ionicons size={26} name="home-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="friends"
        options={{
          title: "Amigos",
          tabBarIcon: ({ color }) => <Ionicons size={26} name="people-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: "Mapa",
          tabBarIcon: () => (
            <View style={{ width: 38, height: 38, marginTop: -8, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary }}>
              <Ionicons size={23} name="location-outline" color="#17120E" />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: "Chat",
          tabBarIcon: ({ color }) => <Ionicons size={26} name="chatbubble-ellipses-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="activity"
        options={{
          href: null,
          title: "Actividad",
        }}
      />
      <Tabs.Screen
        name="events"
        options={{
          title: "Eventos",
          tabBarIcon: ({ color }) => <TicketStarIcon color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="stories"
        options={{ href: null }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          href: null,
          title: "Perfil",
        }}
      />
      </Tabs>
      <LocationConsentPrompt />
    </View>
  );
}
