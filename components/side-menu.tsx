import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { Alert, Linking, Modal, Pressable, ScrollView, Switch, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useJuntesBadge } from "@/hooks/use-juntes";
import { clearProfileLocation } from "@/lib/location-sharing";
import { supabase } from "@/lib/supabase";
import { useThemeContext } from "@/lib/theme-provider";

type IconName = ComponentProps<typeof Ionicons>["name"];
type PrivacyField = "is_public" | "discoverable_nearby" | "location_sharing";

export function SideMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { user, logout } = useAuth({ autoFetch: true });
  const { colorScheme, setColorScheme } = useThemeContext();
  const juntesBadge = useJuntesBadge(user?.id, visible);
  const panelWidth = Math.min(340, width * 0.78);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  // null = aún sin leer: los interruptores se muestran deshabilitados, el menú no espera.
  const [privacy, setPrivacy] = useState<Record<PrivacyField, boolean> | null>(null);

  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  useEffect(() => {
    if (!visible) setIsConfirmingDelete(false);
  }, [visible]);

  useEffect(() => {
    if (!visible || !user?.id) return;
    let active = true;
    void supabase
      .from("profiles")
      .select("is_public, discoverable_nearby, location_sharing")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        setPrivacy({
          is_public: Boolean(data.is_public),
          discoverable_nearby: Boolean(data.discoverable_nearby),
          location_sharing: data.location_sharing !== false,
        });
      });
    return () => {
      active = false;
    };
  }, [user?.id, visible]);

  const toggle = useCallback(
    async (field: PrivacyField, value: boolean) => {
      if (!user) return;
      setPrivacy((current) => (current ? { ...current, [field]: value } : current));
      try {
        const { error } = await supabase.from("profiles").update({ [field]: value } as never).eq("id", user.id);
        if (error) throw error;
        if (field === "location_sharing" && !value) await clearProfileLocation(user.id);
      } catch (error) {
        setPrivacy((current) => (current ? { ...current, [field]: !value } : current));
        Alert.alert("No se pudo guardar", error instanceof Error ? error.message : "Revisa la conexión e inténtalo de nuevo.");
      }
    },
    [user],
  );

  const confirmLogout = () => {
    Alert.alert("Cerrar sesión", "¿Quieres cerrar la sesión de esta cuenta?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Cerrar sesión",
        style: "destructive",
        onPress: () => {
          onClose();
          void logout().catch((error) => Alert.alert("Error", error instanceof Error ? error.message : "No se pudo cerrar la sesión."));
        },
      },
    ]);
  };

  const deleteAccount = async () => {
    if (isDeletingAccount || deleteConfirmation.trim().toUpperCase() !== "ELIMINAR") return;
    try {
      setIsDeletingAccount(true);
      const { error } = await supabase.functions.invoke("delete-account");
      if (error) throw error;
      onClose();
      await logout();
      router.replace("/login");
    } catch {
      Alert.alert("No se pudo eliminar la cuenta", "No se borró nada; revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const confirmDelete = () => {
    setDeleteConfirmation("");
    setIsConfirmingDelete(true);
  };

  const row = (label: string, icon: IconName, onPress: () => void, color = colors.foreground, trailing?: IconName) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52, paddingHorizontal: 16, opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name={icon} size={22} color={color} />
      <Text style={{ flex: 1, fontSize: 15, color }}>{label}</Text>
      {trailing ? <Ionicons name={trailing} size={18} color={colors.muted} /> : null}
    </Pressable>
  );

  const switchRow = (label: string, field: PrivacyField) => (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 48, paddingLeft: 52, paddingRight: 12 }}>
      <Text style={{ flex: 1, fontSize: 14, color: colors.foreground }}>{label}</Text>
      <Switch accessibilityLabel={label} disabled={!privacy} value={privacy?.[field] ?? false} onValueChange={(value) => void toggle(field, value)} trackColor={{ true: colors.primary }} />
    </View>
  );

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="none" onRequestClose={() => (isConfirmingDelete ? setIsConfirmingDelete(false) : onClose())}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: panelWidth, paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom, 12), backgroundColor: colors.surface, borderRightWidth: 1, borderRightColor: colors.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 16, paddingRight: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Text style={{ fontSize: 18, fontWeight: "800", color: colors.foreground }}>Menú</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar menú" hitSlop={8} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="close" size={26} color={colors.foreground} />
            </Pressable>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 8 }}>
            {row("Perfil", "person-outline", () => { onClose(); router.push("/(tabs)/profile"); })}
            <Pressable onPress={() => { onClose(); router.push("/juntes" as never); }} accessibilityRole="button" accessibilityLabel={juntesBadge ? `Juntes, ${juntesBadge} pendientes` : "Juntes"} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52, paddingHorizontal: 16, opacity: pressed ? 0.6 : 1 })}>
              <Ionicons name="people" size={22} color={colors.primary} />
              <Text style={{ flex: 1, fontSize: 15, fontWeight: "800", color: colors.primary }}>Juntes</Text>
              {juntesBadge ? (
                <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary }}>
                  <Text style={{ fontSize: 11, fontWeight: "800", color: colors.onPrimary }}>{juntesBadge > 99 ? "99+" : juntesBadge}</Text>
                </View>
              ) : null}
            </Pressable>
            {row("Descubre", "globe-outline", () => { onClose(); router.push("/descubre" as never); })}
            {row("Configuración de privacidad", "shield-outline", () => setPrivacyOpen((open) => !open), colors.foreground, privacyOpen ? "chevron-up" : "chevron-down")}
            {privacyOpen ? (
              <View>
                {switchRow("Perfil público", "is_public")}
                {switchRow("Visible en Radar Junte", "discoverable_nearby")}
                {switchRow("Ubicación", "location_sharing")}
                <Pressable onPress={() => void Linking.openSettings()} accessibilityRole="button" style={{ minHeight: 40, justifyContent: "center", paddingLeft: 52 }}>
                  <Text style={{ fontSize: 13, color: colors.primary }}>Permisos de ubicación del teléfono</Text>
                </Pressable>
                <Pressable onPress={confirmDelete} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingLeft: 52 }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: colors.error }}>Eliminar cuenta</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52, paddingLeft: 16, paddingRight: 12 }}>
              <Ionicons name="contrast-outline" size={22} color={colors.foreground} />
              <Text style={{ flex: 1, fontSize: 15, color: colors.foreground }}>Modo oscuro</Text>
              <Switch accessibilityLabel="Modo claro / oscuro" value={colorScheme === "dark"} onValueChange={(dark) => setColorScheme(dark ? "dark" : "light")} trackColor={{ true: colors.primary }} />
            </View>
          </ScrollView>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
            {row("Cerrar sesión", "log-out-outline", confirmLogout, colors.error)}
          </View>
        </View>
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} onPress={onClose} accessibilityLabel="Cerrar menú" />
      </View>
      {isConfirmingDelete ? (
        <KeyboardSafeView modal gap={24} bottomInset={24} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,0.62)" }}>
          <View style={{ borderRadius: 20, padding: 20, backgroundColor: colors.surface }}>
            <Text style={{ fontSize: 18, fontWeight: "800", color: colors.foreground }}>¿Eliminar tu cuenta?</Text>
            <Text style={{ marginTop: 8, fontSize: 13, lineHeight: 19, color: colors.muted }}>Es permanente: se borran tu perfil, amistades, historias, mensajes y notificaciones. Escribe ELIMINAR para confirmar.</Text>
            <TextInput accessibilityLabel="Escribe ELIMINAR para confirmar" value={deleteConfirmation} onChangeText={setDeleteConfirmation} autoCapitalize="characters" returnKeyType="done" editable={!isDeletingAccount} placeholder="ELIMINAR" placeholderTextColor={colors.muted} style={{ marginTop: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, color: colors.foreground }} />
            <View style={{ marginTop: 16, flexDirection: "row", justifyContent: "flex-end", gap: 24 }}>
              <Pressable disabled={isDeletingAccount} onPress={() => setIsConfirmingDelete(false)} style={{ minHeight: 44, justifyContent: "center" }}>
                <Text style={{ fontWeight: "700", color: colors.foreground }}>Cancelar</Text>
              </Pressable>
              <Pressable disabled={isDeletingAccount || deleteConfirmation.trim().toUpperCase() !== "ELIMINAR"} onPress={() => void deleteAccount()} style={{ minHeight: 44, justifyContent: "center", opacity: deleteConfirmation.trim().toUpperCase() === "ELIMINAR" ? 1 : 0.4 }}>
                <Text style={{ fontWeight: "800", color: colors.error }}>{isDeletingAccount ? "Eliminando…" : "Eliminar cuenta"}</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardSafeView>
      ) : null}
    </Modal>
  );
}
