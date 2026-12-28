import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, Text, View } from "react-native";
import { useColors } from "@/hooks/use-colors";
import { tallyPoll, type JuntePerson, type JuntePoll, type JunteVote } from "@/lib/juntes/model";

type Props = { poll: JuntePoll; votes: readonly JunteVote[]; userId: string; people: Map<string, JuntePerson>; onVote: (pollId: string, optionId: string) => void };

export function PollCard({ poll, votes, userId, people, onVote }: Props) {
  const colors = useColors();
  const { total, options } = tallyPoll(poll, votes, userId);
  return (
    <View style={{ gap: 8, minWidth: 240 }}>
      <Text style={{ fontSize: 16, fontWeight: "800", color: colors.foreground }}>📊 {poll.question}</Text>
      {options.map((option) => {
        const names = option.voters.map((id) => (id === userId ? "Tú" : people.get(id)?.name ?? "Alguien"));
        return (
          <Pressable
            key={option.id}
            onPress={() => onVote(poll.id, option.id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: option.selected }}
            accessibilityLabel={`${option.label}, ${option.count} ${option.count === 1 ? "voto" : "votos"}, ${option.percent} por ciento`}
            style={({ pressed }) => ({ minHeight: 48, justifyContent: "center", overflow: "hidden", borderRadius: 12, borderWidth: 1, borderColor: option.selected ? colors.primary : colors.border, backgroundColor: colors.background, paddingHorizontal: 12, paddingVertical: 8, opacity: pressed ? 0.75 : 1 })}
          >
            <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${option.percent}%`, backgroundColor: `${colors.primary}33` }} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name={option.selected ? "checkmark-circle" : "ellipse-outline"} size={20} color={option.selected ? colors.primary : colors.muted} />
              <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: colors.foreground }}>{option.label}</Text>
              <Text style={{ fontSize: 13, fontWeight: "700", color: colors.muted }}>{option.percent}%</Text>
            </View>
            {names.length ? <Text numberOfLines={1} style={{ marginLeft: 28, fontSize: 12, color: colors.muted }}>{names.slice(0, 3).join(", ")}{names.length > 3 ? ` y ${names.length - 3} más` : ""}</Text> : null}
          </Pressable>
        );
      })}
      <Text style={{ fontSize: 12, color: colors.muted }}>{total === 0 ? "Aún no hay votos" : `${total} ${total === 1 ? "voto" : "votos"}`} · Toca para votar o cambiar</Text>
    </View>
  );
}
