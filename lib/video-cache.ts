import * as LegacyFileSystem from "expo-file-system/legacy";

const inFlightDownloads = new Map<string, Promise<string>>();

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
 * Devuelve URI local si el video ya está en caché; si no, dispara descarga
 * en segundo plano y reproduce desde la URL remota.
 */
export async function resolveCachedVideoUri(remoteUrl: string, cacheKey?: string): Promise<string> {
  if (!remoteUrl || remoteUrl.startsWith("file://")) return remoteUrl;
  const base = LegacyFileSystem.cacheDirectory;
  if (!base) return remoteUrl;
  const stableKey = stableCacheKey(remoteUrl, cacheKey);

  const dir = `${base}video-cache/`;
  try {
    await LegacyFileSystem.makeDirectoryAsync(dir, { intermediates: true });
  } catch {
    // ya existe
  }

  const local = `${dir}${safeFileName(stableKey, remoteUrl)}`;
  try {
    const info = await LegacyFileSystem.getInfoAsync(local);
    if (info.exists && (info.size ?? 0) > 0) return local;
  } catch {
    // seguir con remoto
  }

  const pending = inFlightDownloads.get(stableKey) ?? (() => {
    const download = LegacyFileSystem.downloadAsync(remoteUrl, local)
      .then((result) => (result.status >= 200 && result.status < 300 ? result.uri : remoteUrl))
      .catch(() => remoteUrl)
      .finally(() => inFlightDownloads.delete(stableKey));
    inFlightDownloads.set(stableKey, download);
    return download;
  })();

  return pending;
}
