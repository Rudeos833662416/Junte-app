import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { Image } from "expo-image";
import { useAudioPlayerStatus, type AudioPlayer } from "expo-audio";
import type { ChatMessage } from "@/lib/chat-message-model";
import { resolveCachedChatAudio, resolveCachedChatMedia } from "@/lib/media-upload";

type Palette = { primary: string; background: string; foreground: string; muted: string };

const resolvedMedia = new Map<string, string>();
const isLocalUri = (uri?: string | null) => Boolean(uri && (uri.startsWith("file:") || uri.startsWith("/")));

/**
 * Resuelve el archivo solo cuando la burbuja está en pantalla. Antes el chat descargaba
 * todos los adjuntos antes de pintar los mensajes.
 */
function useChatMediaUri(path: string | null | undefined, hint: string | null | undefined) {
  const usableHint = isLocalUri(hint) || !path ? hint ?? null : null;
  const [uri, setUri] = useState<string | null>(() => (path ? resolvedMedia.get(path) : null) ?? usableHint);
  const [failed, setFailed] = useState(false);

  const resolve = useCallback(async () => {
    if (!path) {
      setFailed(true);
      return;
    }
    setFailed(false);
    const next = await resolveCachedChatMedia(path).catch(() => null);
    if (next) {
      resolvedMedia.set(path, next);
      setUri(next);
    } else {
      setFailed(true);
    }
  }, [path]);

  useEffect(() => {
    if (!uri && path) void resolve();
  }, [path, resolve, uri]);

  const onError = useCallback(() => {
    // El archivo local pudo borrarse de la caché: se intenta una descarga nueva.
    if (path && uri && isLocalUri(uri) && !resolvedMedia.has(path)) {
      setUri(null);
      return;
    }
    if (path) resolvedMedia.delete(path);
    setFailed(true);
  }, [path, uri]);

  return { uri, failed, retry: resolve, onError };
}

export function ChatVisualBody({
  item,
  mine,
  colors,
  onOpen,
  onLongPress,
}: {
  item: ChatMessage;
  mine: boolean;
  colors: Palette;
  onOpen: (uri: string) => void;
  onLongPress: () => void;
}) {
  const { uri, failed, retry, onError } = useChatMediaUri(item.media_path, item.media_url);
  const isVideo = item.kind === "video";
  return (
    <View>
      <Pressable
        onPress={() => {
          if (failed) void retry();
          else if (uri) onOpen(uri);
        }}
        onLongPress={onLongPress}
        delayLongPress={280}
        accessibilityRole="button"
        accessibilityLabel={failed ? "Reintentar descarga" : isVideo ? "Abrir vídeo" : "Abrir imagen"}
        style={{ width: 220, height: 220, borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: mine ? "rgba(0,0,0,0.18)" : `${colors.muted}22` }}
      >
        {uri && !failed ? (
          <Image source={{ uri }} style={{ width: 220, height: 220 }} contentFit="cover" transition={120} onError={onError} />
        ) : failed ? (
          <>
            <MaterialIcons name="refresh" size={26} color={mine ? colors.background : colors.muted} />
            <Text style={{ marginTop: 4, fontSize: 12, color: mine ? colors.background : colors.muted }}>Toca para reintentar</Text>
          </>
        ) : (
          <ActivityIndicator color={mine ? colors.background : colors.primary} />
        )}
        {isVideo && uri && !failed ? (
          <View pointerEvents="none" style={{ position: "absolute", width: 44, height: 44, borderRadius: 22, backgroundColor: "#00000088", alignItems: "center", justifyContent: "center" }}>
            <MaterialIcons name="play-arrow" size={28} color="#FFFFFF" />
          </View>
        ) : null}
      </Pressable>
      {item.body ? (
        <Text style={{ color: mine ? colors.background : colors.foreground, marginTop: 6, maxWidth: 220 }}>{item.body}</Text>
      ) : null}
    </View>
  );
}

export function formatVoiceTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

type VoiceLayoutProps = {
  mine: boolean;
  colors: Palette;
  playing: boolean;
  progress: number;
  label: string;
  onToggle: () => void;
  onLongPress: () => void;
};

function VoiceLayout({ mine, colors, playing, progress, label, onToggle, onLongPress }: VoiceLayoutProps) {
  return (
    <View style={{ minHeight: 44, minWidth: 200, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Pressable
        onPress={onToggle}
        onLongPress={onLongPress}
        delayLongPress={280}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={playing ? "Pausar nota de voz" : "Reproducir nota de voz"}
        style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: mine ? `${colors.background}24` : `${colors.primary}20`, alignItems: "center", justifyContent: "center" }}
      >
        <MaterialIcons name={playing ? "pause" : "play-arrow"} size={24} color={mine ? colors.background : colors.foreground} />
      </Pressable>
      <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: mine ? `${colors.background}38` : `${colors.primary}28` }}>
        <View style={{ width: `${Math.round(progress * 100)}%`, height: 4, borderRadius: 2, backgroundColor: mine ? colors.background : colors.primary }} />
      </View>
      <Text style={{ color: mine ? `${colors.background}CC` : colors.muted, fontSize: 11, fontVariant: ["tabular-nums"] }}>{label}</Text>
    </View>
  );
}

function ActiveVoice({ player, durationMs, ...rest }: Omit<VoiceLayoutProps, "playing" | "progress" | "label"> & { player: AudioPlayer; durationMs: number }) {
  // Solo la nota que suena escucha al reproductor; el resto del chat no se repinta.
  const status = useAudioPlayerStatus(player);
  const total = status.duration > 0 ? status.duration : Math.max(1, durationMs / 1000);
  const current = Math.min(total, status.currentTime ?? 0);
  return (
    <VoiceLayout
      {...rest}
      playing={status.playing}
      progress={Math.max(0, Math.min(1, current / total))}
      label={formatVoiceTime(status.playing || current > 0 ? current : total)}
    />
  );
}

export function ChatVoiceBody({
  item,
  mine,
  colors,
  active,
  player,
  onToggle,
  onLongPress,
}: {
  item: ChatMessage;
  mine: boolean;
  colors: Palette;
  active: boolean;
  player: AudioPlayer;
  onToggle: () => void;
  onLongPress: () => void;
}) {
  useEffect(() => {
    // Descarga anticipada al hacerse visible: al pulsar play suena al momento.
    if (item.audio_path && !isLocalUri(item.audio_url)) void resolveCachedChatAudio(item.audio_path).catch(() => null);
  }, [item.audio_path, item.audio_url]);
  const shared = { mine, colors, onToggle, onLongPress };
  if (active) return <ActiveVoice {...shared} player={player} durationMs={item.duration_ms ?? 1000} />;
  return <VoiceLayout {...shared} playing={false} progress={0} label={formatVoiceTime((item.duration_ms ?? 1000) / 1000)} />;
}
