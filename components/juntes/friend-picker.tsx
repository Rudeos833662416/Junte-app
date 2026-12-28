import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";
import { useColors } from "@/hooks/use-colors";
import { fetchFriends } from "@/lib/juntes/api";

type Props = { selected: string[]; exclude?: ReadonlySet<string>; onChange: (ids: string[]) => void };

export function FriendPicker({ selected, exclude, onChange }: Props) {
  const colors = useColors();
  const [friends, setFriends] = useState<{ id: string; name: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let disposed = false;
    fetchFriends().then((list) => {
      if (!disposed) setFriends(list);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
    };
  }, [attempt]);

  if (failed) {
    return (
      <Pressable onPress={() => { setFailed(false); setAttempt((value) => value + 1); }} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: colors.muted }}>No se cargaron tus amigos. <Text style={{ fontWeight: "800", color: colors.primary }}>Reintentar</Text></Text>
      </Pressable>
    );
  }
  if (!friends) return <ActivityIndicator color={colors.primary} style={{ paddingVertical: 14 }} />;
  const available = friends.filter((friend) => !exclude?.has(friend.id));
  if (!available.length) return <Text style={{ paddingVertical: 10, color: colors.muted }}>{friends.length ? "Todos tus amigos ya están aquí." : "Aún no tienes amigos agregados en Junta2."}</Text>;
  return available.map((friend) => {
    const checked = selected.includes(friend.id);
    return (
      <Pressable key={friend.id} onPress={() => onChange(checked ? selected.filter((id) => id !== friend.id) : [...selected, friend.id])} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={friend.name} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={24} color={checked ? colors.primary : colors.muted} />
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, color: colors.foreground }}>{friend.name}</Text>
      </Pressable>
    );
  });
}
