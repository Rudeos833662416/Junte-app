import * as FileSystem from "expo-file-system/legacy";

/**
 * Caché de medios en disco con descarga atómica y límite de tamaño/edad.
 * - Descarga a "<archivo>.part" y solo renombra si el estado HTTP es 2xx
 *   (antes un corte o un 4xx dejaba un archivo corrupto que luego se reutilizaba).
 * - pruneCacheDir() borra huérfanos .part, archivos de más de 48 h y, si se supera
 *   el tope, los más antiguos primero.
 */
const MAX_CACHE_BYTES = 300 * 1024 * 1024;
const MAX_CACHE_AGE_MS = 48 * 60 * 60 * 1000;
const STALE_PART_MS = 10 * 60 * 1000;

const inFlight = new Map<string, Promise<string | null>>();
const pruning = new Map<string, Promise<void>>();

export async function ensureCacheDir(folder: string): Promise<string | null> {
  const base = FileSystem.cacheDirectory;
  if (!base) return null;
  const dir = `${base}${folder}`;
  try {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  } catch {
    // ya existe
  }
  return dir;
}

export async function cachedFileIfValid(localUri: string): Promise<string | null> {
  try {
    const info = await FileSystem.getInfoAsync(localUri);
    if (info.exists && (info.size ?? 0) > 0) return localUri;
  } catch {
    // se trata como no cacheado
  }
  return null;
}

/** Descarga atómica y deduplicada. Devuelve la URI local o null si falló. */
export function downloadIntoCache(remoteUrl: string, localUri: string): Promise<string | null> {
  const existing = inFlight.get(localUri);
  if (existing) return existing;

  const request = (async () => {
    const part = `${localUri}.part`;
    try {
      const result = await FileSystem.downloadAsync(remoteUrl, part);
      if (result.status >= 200 && result.status < 300) {
        await FileSystem.deleteAsync(localUri, { idempotent: true });
        await FileSystem.moveAsync({ from: part, to: localUri });
        void pruneCacheDir(localUri.slice(0, localUri.lastIndexOf("/") + 1));
        return localUri;
      }
    } catch {
      // sin red o Storage no disponible: el llamador conserva la URL remota
    }
    await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => undefined);
    return null;
  })().finally(() => {
    inFlight.delete(localUri);
  });

  inFlight.set(localUri, request);
  return request;
}

export function pruneCacheDir(dir: string): Promise<void> {
  const running = pruning.get(dir);
  if (running) return running;

  const job = (async () => {
    let names: string[];
    try {
      names = await FileSystem.readDirectoryAsync(dir);
    } catch {
      return;
    }

    const now = Date.now();
    const files: { uri: string; size: number; mtime: number }[] = [];
    for (const name of names) {
      const uri = `${dir}${name}`;
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (!info.exists || info.isDirectory) continue;
        const mtime = (info.modificationTime ?? 0) * 1000;
        const size = info.size ?? 0;
        const age = now - mtime;
        const isPart = name.endsWith(".part");
        if (size === 0 || (isPart && age > STALE_PART_MS) || (!isPart && age > MAX_CACHE_AGE_MS)) {
          await FileSystem.deleteAsync(uri, { idempotent: true });
          continue;
        }
        if (!isPart) files.push({ uri, size, mtime });
      } catch {
        // archivo inaccesible: se ignora
      }
    }

    let total = files.reduce((sum, file) => sum + file.size, 0);
    if (total <= MAX_CACHE_BYTES) return;
    files.sort((a, b) => a.mtime - b.mtime);
    for (const file of files) {
      if (total <= MAX_CACHE_BYTES * 0.8) break;
      await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
      total -= file.size;
    }
  })().finally(() => {
    pruning.delete(dir);
  });

  pruning.set(dir, job);
  return job;
}
