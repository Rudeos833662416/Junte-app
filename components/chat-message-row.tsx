import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { countMessageReactions } from "@/lib/chat-message-model";
import { formatChatDateLabel, isSameMessageGroup, type CachedChatMessage } from "@/lib/chat-store";

export type ChatRowMessage = CachedChatMessage & {
  trim_start_ms?: number | null;
  trim_end_ms?: number | null;
  is_muted?: boolean | null;
  overlay_text?: string | null;
  location_payload?: unknown;
};

type Colors = {
  primary: string;
  background: string;
  surface: string;
  muted: string;
  error: string;
};

type Props = {
  item: ChatRowMessage;
  previous?: ChatRowMessage;
  mine: boolean;
  colors: Colors;
  onReply: (item: ChatRowMessage) => void;
  onLongPress: (item: ChatRowMessage) => void;
  onRetry: (item: ChatRowMessage) => void;
  renderBody: (item: ChatRowMessage, mine: boolean) => React.ReactNode;
  Swipeable: React.ComponentType<any>;
  onToggleReaction: (item: ChatRowMessage, emoji: string) => void;
  myUserId?: string;
  otherName: string;
  /** La nota de voz de esta fila es la que está cargada en el reproductor */
  voiceActive?: boolean;
  /** Si se define, muestra el separador con este texto (ej. "3 mensajes sin leer") */
  unreadSeparatorLabel?: string | null;
};

function ChatMessageRowImpl({
  item,
  previous,
  mine,
  colors,
  onReply,
  onLongPress,
  onRetry,
  renderBody,
  Swipeable,
  onToggleReaction,
  myUserId,
  otherName,
  unreadSeparatorLabel = null,
}: Props) {
  const grouped = isSameMessageGroup(item, previous);
  const showDateSeparator =
    !previous || formatChatDateLabel(item.created_at) !== formatChatDateLabel(previous.created_at);
  const deliveryStatus =
    item.mutationStatus === "failed"
      ? "failed"
      : item.pending
        ? "sending"
        : item.read_at
          ? "read"
          : item.delivered_at
            ? "delivered"
            : "sent";

  const reactions = item.deleted_at ? [] : Object.entries(countMessageReactions(item.reactions));
  const myReaction = myUserId ? item.reactions?.[myUserId] : undefined;

  return (
    <View style={{ width: "100%" }}>
      {unreadSeparatorLabel ? (
        <View style={{ width: "100%", alignItems: "center", marginVertical: 10 }}>
          <View
            style={{
              paddingHorizontal: 12,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: `${colors.primary}22`,
            }}
          >
            <Text style={{ color: colors.primary, fontSize: 11, fontWeight: "800" }}>{unreadSeparatorLabel}</Text>
          </View>
        </View>
      ) : null}
      <Swipeable
        onReply={() => onReply(item)}
        color={colors.primary}
        iconColor={colors.background}
        onLongPress={() => onLongPress(item)}
        delayLongPress={280}
        accessibilityHint="Mantén pulsado para ver opciones"
        accessibilityLabel={mine ? "Tu mensaje" : "Mensaje recibido"}
      >
        <View
          style={{
            alignSelf: mine ? "flex-end" : "flex-start",
            maxWidth: "82%",
            marginTop: grouped ? 2 : 8,
            marginBottom: 2,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 16,
            backgroundColor: mine ? colors.primary : colors.surface,
            opacity: item.pending ? 0.72 : 1,
          }}
        >
          {item.reply_to_body && !item.deleted_at ? (
            <View
              style={{
                marginBottom: 6,
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: 10,
                backgroundColor: mine ? "rgba(0,0,0,0.18)" : `${colors.primary}14`,
              }}
            >
              <Text style={{ color: mine ? colors.background : colors.primary, fontSize: 12, fontWeight: "800" }} numberOfLines={1}>
                {item.reply_to_sender_id === myUserId ? "Tú" : otherName}
              </Text>
              <Text style={{ color: mine ? `${colors.background}CC` : colors.muted, fontSize: 12 }} numberOfLines={2}>
                {item.reply_to_body}
              </Text>
            </View>
          ) : null}
          {renderBody(item, mine)}
          <View style={{ marginTop: 4, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
            {item.mutationStatus === "failed" ? (
              <Pressable onPress={() => onRetry(item)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Reintentar envío">
                <MaterialIcons name="error-outline" size={14} color={mine ? colors.background : colors.error} />
              </Pressable>
            ) : null}
            <Text style={{ color: mine ? `${colors.background}CC` : colors.muted, fontSize: 10, fontWeight: "600" }}>
              {item.edited_at && !item.deleted_at ? "Editado · " : ""}
              {new Date(item.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </Text>
            {mine && !item.deleted_at ? (
              deliveryStatus === "failed" ? null : deliveryStatus === "sending" ? (
                <MaterialIcons name="schedule" size={14} color={`${colors.background}CC`} />
              ) : deliveryStatus === "sent" ? (
                <MaterialIcons name="done" size={14} color={`${colors.background}CC`} />
              ) : (
                <MaterialIcons
                  name="done-all"
                  size={14}
                  color={deliveryStatus === "read" ? "#7DD3FC" : `${colors.background}CC`}
                />
              )
            ) : null}
          </View>
        </View>
      </Swipeable>
      {reactions.length > 0 ? (
        <View style={{ alignSelf: mine ? "flex-end" : "flex-start", flexDirection: "row", gap: 4, marginTop: -8, marginBottom: 4, marginHorizontal: 10 }}>
          {reactions.map(([emoji, count]) => (
            <Pressable
              key={emoji}
              onPress={() => onToggleReaction(item, emoji)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`${count} ${count === 1 ? "reacción" : "reacciones"} ${emoji}${myReaction === emoji ? ", incluida la tuya. Toca para quitarla" : ""}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 12, borderWidth: 2, borderColor: colors.background, backgroundColor: colors.surface }}
            >
              <Text style={{ fontSize: 14 }}>{emoji}</Text>
              {count > 1 ? <Text style={{ color: colors.muted, fontSize: 11, fontWeight: "700" }}>{count}</Text> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {showDateSeparator ? (
        <View style={{ width: "100%", alignItems: "center", marginTop: 12, marginBottom: 4 }}>
          <Text style={{ color: colors.muted, fontSize: 10, fontWeight: "800", letterSpacing: 0.6 }}>
            {formatChatDateLabel(item.created_at)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function propsAreEqual(prev: Props, next: Props) {
  const a = prev.item;
  const b = next.item;
  return (
    a.id === b.id &&
    a.body === b.body &&
    a.read_at === b.read_at &&
    a.delivered_at === b.delivered_at &&
    a.pending === b.pending &&
    a.mutationStatus === b.mutationStatus &&
    a.edited_at === b.edited_at &&
    a.deleted_at === b.deleted_at &&
    a.media_url === b.media_url &&
    a.audio_url === b.audio_url &&
    a.reactions === b.reactions &&
    a.overlay_text === b.overlay_text &&
    prev.mine === next.mine &&
    prev.previous?.id === next.previous?.id &&
    prev.colors.primary === next.colors.primary &&
    prev.colors.surface === next.colors.surface &&
    a.audio_path === b.audio_path &&
    a.media_path === b.media_path &&
    a.reply_to_body === b.reply_to_body &&
    prev.colors.background === next.colors.background &&
    prev.colors.muted === next.colors.muted &&
    prev.myUserId === next.myUserId &&
    prev.otherName === next.otherName &&
    prev.voiceActive === next.voiceActive &&
    prev.onToggleReaction === next.onToggleReaction &&
    prev.unreadSeparatorLabel === next.unreadSeparatorLabel &&
    prev.onReply === next.onReply &&
    prev.onLongPress === next.onLongPress &&
    prev.onRetry === next.onRetry &&
    prev.renderBody === next.renderBody
  );
}

export const ChatMessageRow = memo(ChatMessageRowImpl, propsAreEqual);
