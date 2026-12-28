import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, Modal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";
import { useColors } from "@/hooks/use-colors";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";

type IconName = ComponentProps<typeof Ionicons>["name"];

export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal visible={visible} transparent statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView modal style={{ justifyContent: "flex-end" }}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.55)" }} />
        <View style={{ maxHeight: height * 0.86, flexShrink: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 18, paddingBottom: Math.max(insets.bottom, 16) }}>
          <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: colors.border, marginTop: 10 }} />
          <View style={{ flexDirection: "row", alignItems: "center", minHeight: 52 }}>
            <Text style={{ flex: 1, fontSize: 18, fontWeight: "800", color: colors.foreground }}>{title}</Text>
            <IconButton icon="close" label="Cerrar" onPress={onClose} />
          </View>
          {children}
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

export function IconButton({ icon, label, onPress, color, size = 24 }: { icon: IconName; label: string; onPress: () => void; color?: string; size?: number }) {
  const colors = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4} style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.55 : 1 })}>
      <Ionicons name={icon} size={size} color={color ?? colors.foreground} />
    </Pressable>
  );
}

export function Button({ label, onPress, icon, busy = false, disabled = false, secondary = false }: { label: string; onPress: () => void; icon?: IconName; busy?: boolean; disabled?: boolean; secondary?: boolean }) {
  const colors = useColors();
  const tint = secondary ? colors.foreground : colors.onPrimary;
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => ({ minHeight: 48, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, borderRadius: 14, borderWidth: secondary ? 1 : 0, borderColor: colors.border, backgroundColor: secondary ? "transparent" : pressed ? colors.primaryPressed : colors.primary, opacity: disabled ? 0.45 : secondary && pressed ? 0.6 : 1 })}
    >
      {busy ? <ActivityIndicator size="small" color={tint} /> : icon ? <Ionicons name={icon} size={19} color={tint} /> : null}
      <Text style={{ fontSize: 15, fontWeight: "800", color: tint }}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, accessibilityLabel }: { label: string; selected: boolean; onPress: () => void; accessibilityLabel?: string }) {
  const colors = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected }} style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.surface, opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ fontSize: 14, fontWeight: "700", color: selected ? colors.onPrimary : colors.foreground }}>{label}</Text>
    </Pressable>
  );
}

export function Avatar({ name, uri, size = 40 }: { name: string; uri?: string | null; size?: number }) {
  const colors = useColors();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: colors.border }}>
      {uri ? <Image source={avatarSource(uri)} style={{ width: size, height: size }} contentFit="cover" cachePolicy={AVATAR_CACHE_POLICY} /> : <Text style={{ fontWeight: "800", color: colors.foreground }}>{name.slice(0, 1).toUpperCase()}</Text>}
    </View>
  );
}

export function Empty({ emoji, title, body, children }: { emoji: string; title: string; body: string; children?: ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ flexGrow: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40, paddingHorizontal: 20, gap: 8 }}>
      <Text style={{ fontSize: 44 }}>{emoji}</Text>
      <Text style={{ fontSize: 17, fontWeight: "800", color: colors.foreground, textAlign: "center" }}>{title}</Text>
      <Text style={{ fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: "center", marginBottom: 8 }}>{body}</Text>
      {children}
    </View>
  );
}

export function useInputStyle() {
  const colors = useColors();
  return { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: colors.foreground, backgroundColor: colors.background } as const;
}
