import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { Image } from "expo-image";
import type { ChatMessage } from "@/lib/chat-message-model";
import { resolveCachedChatMedia } from "@/lib/media-upload";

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
