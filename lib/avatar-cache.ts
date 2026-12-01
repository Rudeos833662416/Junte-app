import type { ImageSource } from "expo-image";

/** Mantiene el avatar en memoria y disco para que siga disponible sin conexión. */
export const AVATAR_CACHE_POLICY = "memory-disk" as const;

function stableAvatarUrl(uri: string) {
  try {
    const url = new URL(uri);
    // El perfil añade ?t=... después de cambiar la foto. La ruta ya cambia al
    // subir una imagen nueva; no necesitamos duplicar la caché por ese bust.
    url.searchParams.delete("t");
    return url.toString();
  } catch {
    return uri.replace(/([?&])t=[^&]*&?/i, "$1").replace(/[?&]$/, "");
  }
}

export function avatarCacheKey(uri: string, version?: string | number | null) {
  const normalized = stableAvatarUrl(uri);
  return `avatar:${normalized}${version == null ? "" : `:v${String(version)}`}`;
}

/** Fuente compatible con expo-image; una URL nueva sigue invalidando el avatar. */
export function avatarSource(uri: string, version?: string | number | null): ImageSource {
  return { uri, cacheKey: avatarCacheKey(uri, version) };
}
