import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { useColors } from "@/hooks/use-colors";
import type { JunteMessage } from "@/lib/juntes/model";
import { resolveCachedChatMedia } from "@/lib/media-upload";

type Props = { message: JunteMessage; width: number; height: number; radius?: number; onOpen: (uri: string) => void; onLongPress?: () => void };

export function JuntePhoto({ message, width, height, radius = 12, onOpen, onLongPress }: Props) {
  const colors = useColors();
  const path = message.media_path;
  const [resolved, setResolved] = useState<{ path: string; uri: string | null } | null>(null);

  useEffect(() => {
    if (!path) return;
    let disposed = false;
    void resolveCachedChatMedia(path, "junte-media").catch(() => null).then((uri) => {
      if (!disposed) setResolved({ path, uri });
    });
    return () => {
      disposed = true;
    };
  }, [path]);

  const uri = message.local?.uri ?? (resolved?.path === path ? resolved.uri : null);
  return (
    <Pressable onPress={() => uri && onOpen(uri)} onLongPress={onLongPress} accessibilityRole="imagebutton" accessibilityLabel="Abrir foto" style={{ width, height, borderRadius: radius, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: colors.border }}>
      {uri ? <Image source={{ uri }} style={{ width, height }} contentFit="cover" cachePolicy="disk" recyclingKey={message.id} /> : resolved?.path === path ? null : <ActivityIndicator color={colors.primary} />}
      {message.local?.state === "sending" ? <View style={{ position: "absolute" }}><ActivityIndicator color="#FFFFFF" /></View> : null}
    </Pressable>
  );
}
