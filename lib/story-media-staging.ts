/**
 * Copia el archivo elegido (galería/cámara) a un directorio PROPIO de la app antes de encolarlo.
 * Los archivos de ImagePicker viven en cache/ImagePicker/…, que Android/iOS pueden vaciar en
 * cualquier momento; si la subida se reintenta después, ImageManipulator falla con
 * "Could not load the image … Loading bitmap failed". Con la copia en documentDirectory el
 * envío sobrevive a cierres de la app y a limpiezas de caché.
 */
export type StoryMediaErrorCode = "source_missing" | "unreadable" | "too_large" | "copy_failed";

const MESSAGES: Record<StoryMediaErrorCode, string> = {
  source_missing: "La foto o el vídeo ya no está disponible en tu dispositivo. Vuelve a elegirlo.",
  unreadable: "No pudimos leer ese archivo. Elige otro o vuelve a intentarlo.",
  too_large: "El archivo es demasiado pesado. Elige un clip más ligero o más corto.",
  copy_failed: "No pudimos preparar el archivo para publicarlo. Comprueba el espacio libre e inténtalo de nuevo.",
};

export class StoryMediaError extends Error {
  readonly code: StoryMediaErrorCode;
  /** Reintentar solo no lo arregla: hay que volver a elegir el archivo. */
  readonly retryable = false;

  constructor(code: StoryMediaErrorCode, message?: string) {
    super(message ?? MESSAGES[code]);
    this.name = "StoryMediaError";
    this.code = code;
  }
}

export type StagingFileInfo = { exists: boolean; size?: number; isDirectory?: boolean; modificationTime?: number };

export type StagingFs = {
  documentDirectory: string | null;
  getInfoAsync(uri: string): Promise<StagingFileInfo>;
  makeDirectoryAsync(uri: string): Promise<void>;
  copyAsync(options: { from: string; to: string }): Promise<void>;
  deleteAsync(uri: string): Promise<void>;
  readDirectoryAsync(uri: string): Promise<string[]>;
};

const FOLDER = "story-staging/";
const KNOWN_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|mp4|mov|m4v|webm)$/i;
export const DEFAULT_PRUNE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function extensionFor(uri: string, kind: "image" | "video") {
  const clean = uri.split(/[?#]/, 1)[0];
  const match = clean.match(KNOWN_EXTENSIONS);
  if (match) return match[1].toLowerCase();
  return kind === "video" ? "mp4" : "jpg";
}

function defaultId() {
  const bytes = Array.from({ length: 12 }, () => Math.floor(Math.random() * 256));
  return `${Date.now().toString(36)}-${bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Forma canónica de una ruta para compararla EXACTAMENTE aunque venga codificada o con query. */
function canonicalPath(uri: string) {
  let value = uri.split(/[?#]/, 1)[0];
  try {
    value = decodeURI(value);
  } catch {
    // ruta con % inválido: se compara tal cual
  }
  return value.replace(/\/+$/, "");
}

export function createStoryMediaStaging(fs: StagingFs, options: { makeId?: () => string; now?: () => number } = {}) {
  const makeId = options.makeId ?? defaultId;
  const now = options.now ?? (() => Date.now());

  const directory = () => (fs.documentDirectory ? `${fs.documentDirectory}${FOLDER}` : null);
  const isStaged = (uri: string) => {
    const dir = directory();
    return Boolean(dir && uri.startsWith(dir));
  };

  /** Comprueba que el archivo existe y tiene contenido. content:// no se puede sondear: se omite. */
  async function assertReadable(uri: string): Promise<void> {
    if (!uri) throw new StoryMediaError("source_missing");
    if (/^(https?|content):/i.test(uri)) return;
    let info: StagingFileInfo;
    try {
      info = await fs.getInfoAsync(uri);
    } catch {
      throw new StoryMediaError("unreadable");
    }
    if (!info.exists || info.isDirectory) throw new StoryMediaError("source_missing");
    if (!info.size) throw new StoryMediaError("unreadable");
  }

  async function stage(
    sourceUri: string,
    kind: "image" | "video",
    stageOptions: { maxBytes?: number } = {},
  ): Promise<{ uri: string; size: number; staged: boolean }> {
    if (!sourceUri) throw new StoryMediaError("source_missing");

    if (isStaged(sourceUri)) {
      await assertReadable(sourceUri);
      const info = await fs.getInfoAsync(sourceUri);
      return { uri: sourceUri, size: info.size ?? 0, staged: true };
    }

    let sourceSize: number | undefined;
    if (!/^content:/i.test(sourceUri)) {
      let info: StagingFileInfo;
      try {
        info = await fs.getInfoAsync(sourceUri);
      } catch {
        throw new StoryMediaError("unreadable");
      }
      if (!info.exists || info.isDirectory) throw new StoryMediaError("source_missing");
      if (!info.size) throw new StoryMediaError("unreadable");
      sourceSize = info.size;
    }
    if (stageOptions.maxBytes && sourceSize && sourceSize > stageOptions.maxBytes) {
      throw new StoryMediaError("too_large");
    }

    const dir = directory();
    if (!dir) {
      // Sin documentDirectory no se puede garantizar la copia: se sigue con el original validado.
      return { uri: sourceUri, size: sourceSize ?? 0, staged: false };
    }

    const destination = `${dir}${makeId()}.${extensionFor(sourceUri, kind)}`;
    try {
      await fs.makeDirectoryAsync(dir);
    } catch {
      // ya existe
    }

    try {
      await fs.copyAsync({ from: sourceUri, to: destination });
    } catch (error) {
      await fs.deleteAsync(destination).catch(() => undefined);
      throw normalizeError(error, "copy_failed");
    }

    let copied: StagingFileInfo;
    try {
      copied = await fs.getInfoAsync(destination);
    } catch {
      copied = { exists: false };
    }
    const sizeOk = copied.exists && Boolean(copied.size) && (sourceSize === undefined || copied.size === sourceSize);
    if (!sizeOk) {
      await fs.deleteAsync(destination).catch(() => undefined);
      throw new StoryMediaError("copy_failed");
    }
    return { uri: destination, size: copied.size ?? 0, staged: true };
  }

  async function removeStaged(uri: string | null | undefined): Promise<void> {
    if (!uri || !isStaged(uri)) return;
    await fs.deleteAsync(uri).catch(() => undefined);
  }

  /**
   * Borra copias temporales que ningún envío necesita. Reglas estrictas:
   * - Una ruta incluida en `keep` NUNCA se borra (comparación exacta de rutas canónicas).
   * - Solo se borran archivos con antigüedad CONOCIDA mayor que `maxAgeMs` (7 días por defecto);
   *   si el sistema no informa la fecha de modificación, el archivo se conserva.
   */
  async function prune(pruneOptions: { maxAgeMs?: number; keep?: string[] } = {}): Promise<number> {
    const dir = directory();
    if (!dir) return 0;
    let names: string[];
    try {
      names = await fs.readDirectoryAsync(dir);
    } catch {
      return 0;
    }
    const keep = new Set((pruneOptions.keep ?? []).filter(Boolean).map(canonicalPath));
    const maxAge = pruneOptions.maxAgeMs ?? DEFAULT_PRUNE_AGE_MS;
    let removed = 0;
    for (const name of names) {
      const uri = `${dir}${name}`;
      if (keep.has(canonicalPath(uri))) continue;
      try {
        const info = await fs.getInfoAsync(uri);
        if (!info.exists || info.isDirectory) continue;
        const modifiedAt = (info.modificationTime ?? 0) * 1000;
        if (!(modifiedAt > 0)) continue; // antigüedad desconocida: no se toca
        if (now() - modifiedAt <= maxAge) continue;
        await fs.deleteAsync(uri);
        removed += 1;
      } catch {
        // archivo inaccesible: se ignora
      }
    }
    return removed;
  }

  return { directory, isStaged, assertReadable, stage, removeStaged, prune };
}

const MISSING_FILE_PATTERN =
  /could not load the image|loading bitmap failed|no such file|enoent|does not exist|doesn't exist|not exist|file not found|unable to open|failed to open|not found/i;
const PERMISSION_PATTERN = /permission|denied|eacces|not permitted/i;

/** Traduce errores nativos (ImageManipulator, FileSystem) a mensajes claros para el usuario. */
export function normalizeStoryMediaError(error: unknown): Error {
  return normalizeError(error, "unreadable");
}

function normalizeError(error: unknown, fallback: StoryMediaErrorCode): Error {
  if (error instanceof StoryMediaError) return error;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  if (MISSING_FILE_PATTERN.test(text)) return new StoryMediaError("source_missing");
  if (PERMISSION_PATTERN.test(text)) return new StoryMediaError("unreadable");
  return error instanceof Error ? error : new StoryMediaError(fallback);
}

let stagingPromise: Promise<ReturnType<typeof createStoryMediaStaging>> | null = null;

async function getNativeStaging() {
  if (!stagingPromise) {
    stagingPromise = import("expo-file-system/legacy").then((LegacyFileSystem) => {
      const legacyFs: StagingFs = {
        get documentDirectory() {
          return LegacyFileSystem.documentDirectory;
        },
        async getInfoAsync(uri) {
          const info = await LegacyFileSystem.getInfoAsync(uri);
          return info.exists
            ? { exists: true, size: info.size, isDirectory: info.isDirectory, modificationTime: info.modificationTime }
            : { exists: false };
        },
        async makeDirectoryAsync(uri) {
          await LegacyFileSystem.makeDirectoryAsync(uri, { intermediates: true });
        },
        async copyAsync(options) {
          await LegacyFileSystem.copyAsync(options);
        },
        async deleteAsync(uri) {
          await LegacyFileSystem.deleteAsync(uri, { idempotent: true });
        },
        readDirectoryAsync: (uri) => LegacyFileSystem.readDirectoryAsync(uri),
      };
      return createStoryMediaStaging(legacyFs);
    });
  }
  return stagingPromise;
}

export async function stageStoryMedia(sourceUri: string, kind: "image" | "video", options: { maxBytes?: number } = {}) {
  return (await getNativeStaging()).stage(sourceUri, kind, options);
}

export async function assertMediaReadable(uri: string) {
  return (await getNativeStaging()).assertReadable(uri);
}

export async function removeStagedStoryMedia(uri: string | null | undefined) {
  return (await getNativeStaging()).removeStaged(uri);
}

export async function pruneStoryStaging(options: { maxAgeMs?: number; keep?: string[] } = {}) {
  return (await getNativeStaging()).prune(options);
}

export function isStagedStoryUri(uri: string) {
  return uri.includes("/story-staging/");
}
