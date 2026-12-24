import * as LegacyFileSystem from "expo-file-system/legacy";
import { Platform } from "react-native";
import { compressImageForUpload, uploadUriToStorage } from "@/lib/media-upload";
import { retryTransient } from "@/lib/storage-errors";
import { assertMediaReadable, normalizeStoryMediaError, removeStagedStoryMedia } from "@/lib/story-media-staging";
import { supabase } from "@/lib/supabase";
import { STORY_LIFETIME_MS, type StoryUploadJob } from "@/lib/story-upload-queue";

/** WhatsApp-style story video limits (within Supabase Storage Free 50 MB). */
export const MAX_STORY_VIDEO_BYTES = 45_000_000; // 45 MB
export const MAX_COMPRESSED_VIDEO_BYTES = 45_000_000;
export const MAX_STORY_DURATION_SECONDS = 90;

async function prepareStoryImage(uri: string) {
  return compressImageForUpload(uri, "story");
}

async function prepareStoryVideo(
  uri: string,
  onProgress: (progress: number) => void,
  trimStartSec?: number,
  trimEndSec?: number | null,
) {
  if (Platform.OS === "web") return uri;
  const { compress, getMetadata } = await import("expo-image-and-video-compressor");
  const sourceMetadata = await getMetadata(uri);

  const start = Math.max(0, trimStartSec ?? 0);
  const end =
    trimEndSec != null && Number.isFinite(trimEndSec)
      ? Math.max(start + 1, trimEndSec)
      : Math.min(sourceMetadata.duration || MAX_STORY_DURATION_SECONDS, MAX_STORY_DURATION_SECONDS);
  const segmentSec = Math.max(1, end - start);

  if (segmentSec > MAX_STORY_DURATION_SECONDS + 0.5) {
    throw new Error("El fragmento seleccionado no puede superar 90 segundos.");
  }

  const fullDuration = Math.max(sourceMetadata.duration || segmentSec, segmentSec);
  const estimatedSegmentBytes =
    sourceMetadata.size > 0 ? (sourceMetadata.size * segmentSec) / fullDuration : sourceMetadata.size;
  if (estimatedSegmentBytes > MAX_STORY_VIDEO_BYTES) {
    throw new Error("El fragmento supera ~45 MB. Acorta el recorte o elige un video más ligero.");
  }

  onProgress(0.1);
  const compressedUri = await compress(
    uri,
    {
      bitrate: 1_800_000,
      maxSize: 720,
      codec: "h264",
      speed: "fast",
      minimumFileSizeForCompress: 2_000_000,
      progressDivider: 5,
    },
    (progress) => onProgress(0.1 + progress * 0.65),
  );
  const compressedMetadata = await getMetadata(compressedUri);
  const compressedEstimate =
    compressedMetadata.size > 0
      ? (compressedMetadata.size * segmentSec) / Math.max(compressedMetadata.duration || segmentSec, segmentSec)
      : compressedMetadata.size;
  if (compressedEstimate > MAX_COMPRESSED_VIDEO_BYTES) {
    throw new Error("Tras comprimir, el fragmento sigue por encima de 45 MB. Acorta el recorte.");
  }
  onProgress(0.82);
  return compressedUri;
}

/** Borra los archivos temporales generados al comprimir (nunca el original del usuario). */
async function cleanupIntermediate(finalUri: string, originalUri: string) {
  if (finalUri === originalUri || !finalUri.startsWith("file://")) return;
  await LegacyFileSystem.deleteAsync(finalUri, { idempotent: true }).catch(() => undefined);
}

/**
 * INSERT + 23505 = idempotente. El índice único (user_id, client_id) de 0077 es parcial
 * (WHERE client_id IS NOT NULL) y un upsert con onConflict no lo infiere en Postgres; con
 * insert, si el Estado ya existe por un reintento, la violación única significa "ya publicado".
 */
async function insertStoryRow(row: Record<string, unknown>) {
  await retryTransient(async () => {
    const result = await supabase.from("stories").insert(row as never);
    if (result.error && result.error.code !== "23505") {
      throw Object.assign(new Error(result.error.message), { code: result.error.code });
    }
  });
}

async function assertSessionOwner(job: StoryUploadJob) {
  const session = await supabase.auth.getSession();
  if (session.error) {
    // Sin internet no se puede renovar la sesión: es un fallo de red, no un cambio de cuenta.
    throw Object.assign(session.error, { retryable: session.error.name === "AuthRetryableFetchError" });
  }
  if (session.data.session?.user.id !== job.userId) throw new Error("Tu sesión cambió. Reintenta este estado.");
}

/** El Estado dura 24 h desde que se CREÓ (no desde que termina la subida tras un reintento). */
function expiryFor(job: StoryUploadJob) {
  return new Date(job.createdAt + STORY_LIFETIME_MS).toISOString();
}

async function publishTextStory(job: StoryUploadJob) {
  const text = job.overlayText?.trim();
  if (!text) throw Object.assign(new Error("El estado de texto está vacío."), { retryable: false });
  const { normalizeStoryPrivacyMode, storyVisibilityFromPrivacy } = await import("./story-privacy-settings");
  const mode = normalizeStoryPrivacyMode(job.privacy);
  await insertStoryRow({
    client_id: job.id,
    user_id: job.userId,
    media_url: null,
    media_type: "text",
    text_content: text,
    text_background_color: job.textBackgroundColor ?? null,
    text_font_family: job.textFontFamily ?? null,
    caption: null,
    visibility: storyVisibilityFromPrivacy(mode),
    privacy: mode,
    excluded_user_ids: mode === "friends_except" ? (job.excludedUserIds ?? []) : [],
    included_user_ids: mode === "only_share_with" ? (job.includedUserIds ?? []) : [],
    expires_at: expiryFor(job),
  });
}

export async function processStoryUpload(job: StoryUploadJob, onProgress: (progress: number) => void) {
  await assertSessionOwner(job);

  if (job.type === "text") {
    onProgress(0.5);
    await publishTextStory(job);
    return;
  }

  // Falla pronto y con un mensaje claro si el archivo de origen desapareció.
  try {
    await assertMediaReadable(job.uri);
  } catch (error) {
    throw normalizeStoryMediaError(error);
  }

  let finalUri = job.uri;
  let mimeType = job.type === "video" ? "video/mp4" : "image/jpeg";
  let ext = job.type === "video" ? "mp4" : "jpg";

  try {
    if (job.type === "image") {
      const prepared = await prepareStoryImage(job.uri);
      finalUri = prepared.uri;
      mimeType = prepared.mimeType;
      ext = "jpg";
    } else {
      finalUri = await prepareStoryVideo(job.uri, onProgress, job.trimStart, job.trimEnd);
    }
  } catch (error) {
    throw normalizeStoryMediaError(error);
  }

  onProgress(0.85);
  // La ruta lleva el id único de la publicación: un reintento apunta al MISMO objeto y, si ya
  // se subió, uploadUriToStorage lo trata como éxito (ver isStorageDuplicate).
  const path = `${job.userId}/${job.id}.${ext}`;
  await retryTransient(() => uploadUriToStorage("stories", path, finalUri, mimeType));
  const { data: publicData } = supabase.storage.from("stories").getPublicUrl(path);
  const mediaUrl = publicData.publicUrl;
  const { normalizeStoryPrivacyMode, storyVisibilityFromPrivacy } = await import("./story-privacy-settings");
  const mode = normalizeStoryPrivacyMode(job.privacy);
  await insertStoryRow({
    client_id: job.id,
    user_id: job.userId,
    media_url: mediaUrl,
    media_type: job.type,
    caption: job.caption.trim() || null,
    visibility: storyVisibilityFromPrivacy(mode),
    privacy: mode,
    excluded_user_ids: mode === "friends_except" ? (job.excludedUserIds ?? []) : [],
    included_user_ids: mode === "only_share_with" ? (job.includedUserIds ?? []) : [],
    trim_start_sec: job.type === "video" ? Math.max(0, job.trimStart ?? 0) : 0,
    trim_end_sec: job.type === "video" && job.trimEnd != null ? Math.max(job.trimStart ?? 0, job.trimEnd) : null,
    is_muted: job.type === "video" ? Boolean(job.isMuted) : false,
    text_content: job.overlayText?.trim() || null,
    expires_at: expiryFor(job),
  });

  await cleanupIntermediate(finalUri, job.uri);
  await removeStagedStoryMedia(job.uri);
}
