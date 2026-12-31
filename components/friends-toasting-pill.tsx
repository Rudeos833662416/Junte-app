import { useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { Avatar } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import type { ToastingFace } from "@/hooks/use-friends-toasting";

type Props = { activity: { count: number; city: string | null; faces: ToastingFace[] } | null };

/** Cuántos amigos brindan ahora mismo, con datos reales. Mientras no se sabe, no se muestra. */
export function FriendsToastingPill({ activity }: Props) {
  const colors = useColors();
  const router = useRouter();
  if (!activity) return null;
  const { count, city, faces } = activity;
  const where = city ? ` en ${city}` : "";
  return (
    <Pressable
      onPress={() => router.push("/(tabs)/friends")}
      accessibilityRole="button"
      accessibilityHint="Abre tus amigos"
      style={({ pressed }) => ({ minHeight: 48, alignSelf: "center", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: pressed ? 0.75 : 1 })}
    >
      {faces.length ? (
        <View style={{ flexDirection: "row" }}>
          {faces.map((face, index) => (
            <View key={face.id} style={{ marginLeft: index ? -9 : 0, borderRadius: 15, borderWidth: 2, borderColor: colors.surface }}>
              <Avatar name={face.name} uri={face.avatarUrl} size={26} />
            </View>
          ))}
        </View>
      ) : null}
      {count ? (
        <Text numberOfLines={2} style={{ flexShrink: 1, fontSize: 14, color: colors.foreground }}>
          <Text style={{ fontWeight: "800", color: colors.primary }}>{count === 1 ? "1 amigo activo" : `${count} amigos activos`}</Text>
          {` brindando ahora${where}`}
        </Text>
      ) : (
        <Text style={{ flexShrink: 1, fontSize: 14, color: colors.muted }}>Ningún amigo brindando ahora</Text>
      )}
    </Pressable>
  );
}
