import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { JuntePhoto } from "@/components/juntes/junte-photo";
import { PollCard } from "@/components/juntes/poll-card";
import { useColors } from "@/hooks/use-colors";
import type { JunteMessage, JuntePerson, JuntePoll, JunteVote } from "@/lib/juntes/model";

const PHOTO_WIDTH = 230;

type Props = {
  message: JunteMessage;
  /** Primer mensaje seguido de esa persona: lleva el nombre. */
  showName: boolean;
  dayLabel: string | null;
  userId: string;
  sender: JuntePerson | undefined;
  poll: JuntePoll | undefined;
  /** Solo se pasan en las encuestas, para no repintar el resto al votar. */
  votes: readonly JunteVote[] | null;
  people: Map<string, JuntePerson> | null;
  onVote: (pollId: string, optionId: string) => void;
  onLongPress: (message: JunteMessage) => void;
  onPending: (message: JunteMessage) => void;
  onOpenPhoto: (uri: string) => void;
};

export const JunteMessageRow = memo(function JunteMessageRow({ message, showName, dayLabel, userId, sender, poll, votes, people, onVote, onLongPress, onPending, onOpenPhoto }: Props) {
  const colors = useColors();
  const mine = message.sender_id === userId;
  const isPoll = message.kind === "poll";
  const ink = mine && !isPoll ? colors.onPrimary : colors.foreground;
  const faint = mine && !isPoll ? `${colors.onPrimary}B3` : colors.muted;
  const photoHeight = Math.min(320, Math.max(120, PHOTO_WIDTH * ((message.media_height ?? 1) / (message.media_width || 1))));
  const failed = message.local?.state === "failed";

  return (
    <View>
      {dayLabel ? <Text style={{ alignSelf: "center", marginVertical: 10, fontSize: 11, fontWeight: "800", color: colors.muted }}>{dayLabel}</Text> : null}
      {message.kind === "system" ? (
        <View style={{ alignSelf: "center", maxWidth: "88%", marginVertical: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, backgroundColor: colors.surface }}>
          <Text style={{ fontSize: 12, textAlign: "center", color: colors.muted }}>{message.body}</Text>
        </View>
      ) : (
        <Pressable
          onPress={failed ? () => onPending(message) : undefined}
          onLongPress={() => (message.local ? onPending(message) : onLongPress(message))}
          delayLongPress={300}
          style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "84%", marginTop: showName ? 8 : 3, padding: message.kind === "photo" && !message.deleted_at ? 5 : 10, borderRadius: 18, borderWidth: mine && !isPoll ? 0 : 1, borderColor: colors.border, backgroundColor: mine && !isPoll ? colors.primary : colors.surface }}
        >
          {showName && !mine ? <Text numberOfLines={1} style={{ marginBottom: 3, marginHorizontal: message.kind === "photo" ? 6 : 0, fontSize: 13, fontWeight: "800", color: colors.primary }}>{sender?.name ?? "Alguien"}</Text> : null}
          {message.deleted_at ? (
            <Text style={{ fontSize: 14, fontStyle: "italic", color: faint }}>Mensaje eliminado</Text>
          ) : isPoll ? (
            poll && votes && people ? <PollCard poll={poll} votes={votes} userId={userId} people={people} onVote={onVote} /> : <Text style={{ color: ink }}>📊 {message.body}</Text>
          ) : message.kind === "photo" ? (
            <JuntePhoto message={message} width={PHOTO_WIDTH} height={photoHeight} radius={14} onOpen={failed ? () => onPending(message) : onOpenPhoto} onLongPress={() => (message.local ? onPending(message) : onLongPress(message))} />
          ) : (
            <Text style={{ fontSize: 15, lineHeight: 21, color: ink }}>{message.body}</Text>
          )}
          <View style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-end", gap: 4, marginTop: 3, marginHorizontal: message.kind === "photo" ? 6 : 0 }}>
            {failed ? <Text style={{ fontSize: 11, fontWeight: "800", color: faint }}>No se envió · Toca aquí</Text> : null}
            <Text style={{ fontSize: 10, fontWeight: "600", color: faint }}>{new Date(message.created_at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}</Text>
            {mine && !isPoll && !message.deleted_at ? <Ionicons name={failed ? "alert-circle" : message.local ? "time-outline" : "checkmark"} size={13} color={faint} accessibilityLabel={failed ? "No enviado" : message.local ? "Enviando" : "Enviado"} /> : null}
          </View>
        </Pressable>
      )}
    </View>
  );
});
