import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { Alert, Animated, Modal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useThemeContext } from "@/lib/theme-provider";

type IconName = ComponentProps<typeof Ionicons>["name"];

export function SideMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { logout } = useAuth({ autoFetch: true });
  const { colorScheme, setColorScheme } = useThemeContext();
  const panelWidth = Math.min(320, Math.max((width * 326) / 672, 230));
  const progress = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) setMounted(true);
    Animated.timing(progress, { toValue: visible ? 1 : 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
  }, [progress, visible]);

  const openProfile = useCallback(
    (section?: "ajustes") => {
      onClose();
      router.push({ pathname: "/(tabs)/profile", params: section ? { section, t: String(Date.now()) } : {} });
    },
    [onClose, router],
  );

  const confirmLogout = () => {
    onClose();
    Alert.alert("Cerrar sesión", "¿Quieres cerrar la sesión de esta cuenta?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Cerrar sesión",
        style: "destructive",
        onPress: () => {
          void logout().catch((error) => {
            Alert.alert("Error", error instanceof Error ? error.message : "No se pudo cerrar la sesión.");
          });
        },
      },
    ]);
  };

  const items: { label: string; icon: IconName; onPress: () => void; danger?: boolean }[] = [
    { label: "Perfil", icon: "person-outline", onPress: () => openProfile() },
    { label: "Ubicación", icon: "location-outline", onPress: () => openProfile("ajustes") },
    { label: "Privacidad", icon: "shield-outline", onPress: () => openProfile("ajustes") },
    { label: "Configuración", icon: "settings-outline", onPress: () => openProfile("ajustes") },
    {
      label: "Modo claro / oscuro",
      icon: "contrast-outline",
      onPress: () => setColorScheme(colorScheme === "dark" ? "light" : "dark"),
    },
    { label: "Cerrar sesión", icon: "log-out-outline", onPress: confirmLogout, danger: true },
  ];

  if (!mounted) return null;

  return (
    <Modal visible transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <Animated.View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "rgba(0,0,0,0.35)", opacity: progress }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Cerrar menú" />
      </Animated.View>
      <Animated.View
        style={{
          width: panelWidth,
          flex: 1,
          paddingTop: insets.top + 12,
          backgroundColor: colors.surface,
          borderRightWidth: 1,
          borderRightColor: colors.border,
          transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-panelWidth, 0] }) }],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 16, paddingRight: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <Text style={{ fontSize: 18, fontWeight: "800", color: colors.foreground }}>Menú</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar menú" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={26} color={colors.foreground} />
          </Pressable>
        </View>
        <View style={{ paddingTop: 8 }}>
          {items.map((item) => {
            const color = item.danger ? colors.error : colors.foreground;
            return (
              <Pressable
                key={item.label}
                onPress={item.onPress}
                accessibilityRole="button"
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52, paddingHorizontal: 16, opacity: pressed ? 0.6 : 1 })}
              >
                <Ionicons name={item.icon} size={22} color={color} />
                <Text style={{ flex: 1, fontSize: 15, color }}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Animated.View>
    </Modal>
  );
}
