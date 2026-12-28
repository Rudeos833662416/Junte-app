import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { Button } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { formatActivityTime, formatJunteDate, junteCategory, juntePreview, type Junte } from "@/lib/juntes/model";

type Props = { junte: Junte; responding: boolean; onOpen: (junte: Junte) => void; onRespond: (junte: Junte, accept: boolean) => void };

export const JunteCard = memo(function JunteCard({ junte, responding, onOpen, onRespond }: Props) {
  const colors = useColors();
  const invited = junte.my_status === "invited";
  const preview = juntePreview(junte);
  const people = `${junte.member_count} ${junte.member_count === 1 ? "miembro" : "miembros"}`;
  return (
    <View style={{ marginBottom: 10, borderRadius: 16, borderWidth: 1, borderColor: invited ? colors.primary : colors.border, backgroundColor: colors.surface, opacity: junte.status === "cancelled" ? 0.6 : 1 }}>
      <Pressable
        onPress={() => onOpen(junte)}
        disabled={invited}
        accessibilityRole="button"
        accessibilityLabel={`${junte.name}. ${preview}. ${people}.${junte.unread ? ` ${junte.unread} sin leer.` : ""}`}
        style={({ pressed }) => ({ flexDirection: "row", gap: 12, padding: 12, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
          <Text style={{ fontSize: 24 }}>{junteCategory(junte.category).emoji}</Text>
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: "800", color: colors.foreground }}>{junte.name}</Text>
            {junte.muted ? <Ionicons name="notifications-off-outline" size={14} color={colors.muted} accessibilityLabel="Silenciado" /> : null}
            <Text style={{ fontSize: 12, color: junte.unread ? colors.primary : colors.muted }}>{formatActivityTime(junte.last_at)}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, color: colors.muted }}>{preview}</Text>
            {junte.unread ? (
              <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary }}>
                <Text style={{ fontSize: 11, fontWeight: "800", color: colors.onPrimary }}>{junte.unread > 99 ? "99+" : junte.unread}</Text>
              </View>
            ) : null}
          </View>
          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
            {junte.status === "cancelled" ? "Cancelado" : formatJunteDate(junte.starts_at, junte.time_zone)}{junte.place ? ` · ${junte.place}` : ""} · {people}
          </Text>
        </View>
      </Pressable>
      {invited ? (
        <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 12, paddingBottom: 12 }}>
          <View style={{ flex: 1 }}><Button secondary label="Rechazar" disabled={responding} onPress={() => onRespond(junte, false)} /></View>
          <View style={{ flex: 1 }}><Button label="Unirme" busy={responding} onPress={() => onRespond(junte, true)} /></View>
        </View>
      ) : null}
    </View>
  );
});
