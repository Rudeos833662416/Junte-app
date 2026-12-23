import { useCallback, useState } from "react";
import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import {
  compressImageForUpload,
  uploadUriToStorage,
} from "@/lib/media-upload";

export const MAX_CHAT_VIDEO_BYTES = 45_000_000;

export type PendingChatMedia = {
  uri: string;
  kind: "image" | "video";
  mimeType: string;
  fileSize?: number;
  durationMs?: number;
  trimStartMs?: number;
  trimEndMs?: number;
  isMuted?: boolean;
  overlayText?: string | null;
};

export type ChatMediaMessageFields = {
  kind: "image" | "video";
  media_path: string;
  media_type: string;
  body: string;
  duration_ms: number | null;
  trim_start_ms: number | null;
  trim_end_ms: number | null;
  is_muted: boolean;
  overlay_text: string | null;
};

/** Recibe el archivo por parámetro: sirve igual para el primer envío y para reintentar. */
export async function uploadChatMedia(
  media: PendingChatMedia,
  caption: string,
  senderId: string,
  recipientId: string,
  clientMessageId: string,
): Promise<ChatMediaMessageFields> {
  const isVideo = media.kind === "video";
  if (isVideo && (media.fileSize ?? 0) > MAX_CHAT_VIDEO_BYTES) throw new Error("Vídeo demasiado pesado. Máximo 45 MB.");
  const prepared = isVideo
    ? { uri: media.uri, mimeType: media.mimeType }
    : await compressImageForUpload(media.uri, "feed");
  const mediaPath = `${senderId}/${recipientId}/${clientMessageId}.${isVideo ? "mp4" : "jpg"}`;
  await uploadUriToStorage("chat-media", mediaPath, prepared.uri, prepared.mimeType);
  return {
    kind: media.kind,
    media_path: mediaPath,
    media_type: prepared.mimeType,
    body: caption.trim(),
    duration_ms: isVideo ? media.durationMs ?? null : null,
    trim_start_ms: isVideo ? media.trimStartMs ?? 0 : null,
    trim_end_ms: isVideo ? media.trimEndMs ?? media.durationMs ?? null : null,
    is_muted: isVideo ? Boolean(media.isMuted) : false,
    overlay_text: isVideo ? media.overlayText ?? null : null,
  };
}

export function useChatMedia() {
  const [pending, setPending] = useState<PendingChatMedia | null>(null);
  const [caption, setCaption] = useState("");

  const setPendingMedia = useCallback((media: PendingChatMedia) => {
    setPending(media);
    setCaption(media.overlayText ?? "");
  }, []);

  const clearPending = useCallback(() => {
    setPending(null);
    setCaption("");
  }, []);

  const pickMedia = useCallback(async (source: "library" | "camera") => {
    try {
      if (source === "camera") {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert("Permiso requerido", "Necesitamos acceso a la cámara.");
          return;
        }
        const result = await ImagePicker.launchCameraAsync({
          mediaTypes: ["images", "videos"],
          quality: 0.85,
          videoMaxDuration: 90,
        });
        if (result.canceled || !result.assets[0]) return;
        const asset = result.assets[0];
        const isVideo = (asset.type === "video") || (asset.mimeType?.startsWith("video/") ?? false);
        if (isVideo && (asset.fileSize ?? 0) > MAX_CHAT_VIDEO_BYTES) {
          Alert.alert("Vídeo demasiado pesado", "Máximo 45 MB. Graba un clip más corto.");
          return;
        }
        setPending({
          uri: asset.uri,
          kind: isVideo ? "video" : "image",
          mimeType: asset.mimeType ?? (isVideo ? "video/mp4" : "image/jpeg"),
          fileSize: asset.fileSize,
          durationMs: asset.duration ?? undefined,
        });
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images", "videos"],
        quality: 0.85,
        videoMaxDuration: 90,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const isVideo = (asset.type === "video") || (asset.mimeType?.startsWith("video/") ?? false);
      if (isVideo && (asset.fileSize ?? 0) > MAX_CHAT_VIDEO_BYTES) {
        Alert.alert("Vídeo demasiado pesado", "Máximo 45 MB. Elige un clip más corto.");
        return;
      }
      setPending({
        uri: asset.uri,
        kind: isVideo ? "video" : "image",
        mimeType: asset.mimeType ?? (isVideo ? "video/mp4" : "image/jpeg"),
        fileSize: asset.fileSize,
        durationMs: asset.duration ?? undefined,
      });
    } catch {
      Alert.alert("Error", "No se pudo seleccionar el archivo.");
    }
  }, []);

  return {
    pending,
    caption,
    setCaption,
    setPendingMedia,
    pickMedia,
    clearPending,
  };
}
