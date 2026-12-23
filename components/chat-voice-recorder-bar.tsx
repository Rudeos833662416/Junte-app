import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { formatVoiceTime } from "@/components/chat-message-media";

type Props = {
  startedAt: number | null;
  locked: boolean;
  maxDurationMs: number;
  colors: { surface: string; border: string; foreground: string; muted: string; error: string };
  onDiscard: () => void;
  onMaxDuration: () => void;
};

/** Ocupa el sitio del campo de texto mientras se graba. */
export function ChatVoiceRecorderBar({ startedAt, locked, maxDurationMs, colors, onDiscard, onMaxDuration }: Props) {
  const [elapsed, setElapsed] = useState(0);
  const onMaxRef = useRef(onMaxDuration);
  useEffect(() => {
    onMaxRef.current = onMaxDuration;
  });
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => {
      const next = Date.now() - startedAt;
      setElapsed(next);
      if (next >= maxDurationMs) {
        clearInterval(timer);
        onMaxRef.current();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [maxDurationMs, startedAt]);

  const remaining = maxDurationMs - elapsed;
  const blink = Math.floor(elapsed / 500) % 2 === 0;
  return (
    <View
      style={{ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 24, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingLeft: locked ? 4 : 14, paddingRight: 14 }}
    >
      {locked ? (
        <Pressable onPress={onDiscard} accessibilityRole="button" accessibilityLabel="Descartar nota de voz" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <MaterialIcons name="delete-outline" size={24} color={colors.error} />
        </Pressable>
      ) : null}
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.error, opacity: blink ? 1 : 0.25 }} />
      <Text accessibilityLiveRegion="none" style={{ color: colors.foreground, fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
        {formatVoiceTime(elapsed / 1000)}
      </Text>
      <Text numberOfLines={1} style={{ flex: 1, textAlign: "right", color: colors.muted, fontSize: 13 }}>
        {remaining <= 30_000 ? `Quedan ${Math.max(0, Math.ceil(remaining / 1000))} s` : locked ? "Grabando" : "‹ Desliza para cancelar"}
      </Text>
    </View>
  );
}
