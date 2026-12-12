import { cachedFileIfValid, downloadIntoCache, ensureCacheDir } from "./media-cache";

/** Tope por vídeo en caché: el límite de producto es 45 MB; se deja margen para el contenedor. */
export const MAX_VIDEO_CACHE_FILE_BYTES = 60 * 1024 * 1024;

/** Solo http(s) se descarga; file://, content://, ph://, data: y rutas absolutas ya son locales. */
export function isRemoteVideoUrl(uri: string) {
  return /^https?:\/\//i.test(uri);
}

function stableCacheKey(remoteUrl: string, providedKey?: string) {
  if (providedKey?.trim()) return providedKey.trim();
  try {
    const parsed = new URL(remoteUrl);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return remoteUrl.split(/[?#]/, 1)[0];
  }
}

function safeFileName(cacheKey: string, remoteUrl: string) {
  let hash = 0;
  for (let i = 0; i < cacheKey.length; i += 1) {
    hash = (hash * 31 + cacheKey.charCodeAt(i)) >>> 0;
  }
  const extMatch = remoteUrl.split("?")[0].match(/\.(mp4|mov|webm|m4v)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : "mp4";
  return `v_${hash.toString(16)}.${ext}`;
}

/**
 * Devuelve la URI local al instante si el vídeo ya está en caché; si no, devuelve la URL
 * remota y descarga en segundo plano (atómica y con tope de tamaño/edad) para la próxima vez.
 * Las rutas locales (file://, content://…) se devuelven tal cual y NUNCA se descargan.
 */
export async function resolveCachedVideoUri(remoteUrl: string, cacheKey?: string): Promise<string> {
  if (!remoteUrl || !isRemoteVideoUrl(remoteUrl)) return remoteUrl;
  const dir = await ensureCacheDir("video-cache/");
  if (!dir) return remoteUrl;

  const local = `${dir}${safeFileName(stableCacheKey(remoteUrl, cacheKey), remoteUrl)}`;
  const hit = await cachedFileIfValid(local);
  if (hit) return hit;

  void downloadIntoCache(remoteUrl, local, { maxBytes: MAX_VIDEO_CACHE_FILE_BYTES });
  return remoteUrl;
}
