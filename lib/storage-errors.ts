/**
 * Errores de Supabase Storage y reintentos. Lógica pura (sin React Native) para poder probarla.
 *
 * IMPORTANTE: Storage responde a una ruta duplicada con HTTP **400** y el cuerpo
 *   {"statusCode":"409","error":"Duplicate","message":"The resource already exists"}
 * (no con HTTP 409), por eso comprobar solo response.status === 409 no bastaba.
 */
export type StorageErrorBody = { statusCode?: string; error?: string; message?: string };

export function parseStorageBody(body: string): StorageErrorBody {
  try {
    const parsed = JSON.parse(body || "{}") as Record<string, unknown>;
    return {
      statusCode: parsed.statusCode != null ? String(parsed.statusCode) : undefined,
      error: typeof parsed.error === "string" ? parsed.error : undefined,
      message: typeof parsed.message === "string" ? parsed.message : undefined,
    };
  } catch {
    return { message: body.slice(0, 180) };
  }
}

/** true si Storage dice que el objeto ya existe (subida repetida de la misma publicación). */
export function isStorageDuplicate(status: number, body: string | StorageErrorBody): boolean {
  if (status === 409) return true;
  const parsed = typeof body === "string" ? parseStorageBody(body) : body;
  return (
    parsed.statusCode === "409" ||
    /^duplicate$/i.test(parsed.error ?? "") ||
    /already exists/i.test(parsed.message ?? "")
  );
}

/** Variante para errores ya construidos por supabase-js (storage.upload en web). */
export function isStorageClientDuplicate(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: number | string; statusCode?: number | string; error?: string; message?: string };
  const status = Number(candidate.status ?? 0);
  return isStorageDuplicate(Number.isFinite(status) ? status : 0, {
    statusCode: candidate.statusCode != null ? String(candidate.statusCode) : undefined,
    error: candidate.error,
    message: candidate.message,
  });
}

/** Error de subida con el estado HTTP y si tiene sentido reintentar sin que el usuario haga nada. */
export class StorageUploadError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "StorageUploadError";
    this.status = status;
    this.retryable = status === 408 || status === 425 || status === 429 || status >= 500;
  }
}

export function describeStorageRejection(status: number, body: string): string {
  const parsed = parseStorageBody(body);
  const detail = parsed.message || parsed.error || parsed.statusCode || "";
  if (status === 401 || status === 403) {
    return "No tienes permiso para publicar este archivo. Cierra sesión, vuelve a entrar e inténtalo de nuevo.";
  }
  if (status === 413) return "El archivo es demasiado pesado para subirlo. Elige uno más ligero o acorta el recorte.";
  return `Storage rechazó el archivo (${status})${detail ? `: ${detail}` : ". Revisa los permisos del bucket."}`;
}

const NETWORK_PATTERN =
  /network request failed|failed to fetch|network error|timed? ?out|timeout|tard[oó] demasiado|internet|econn|enotfound|socket|offline|sin conexi[oó]n|aborted|temporarily unavailable|bad gateway|service unavailable/i;

/** ¿Es un fallo transitorio (red, 5xx, 429) que se puede reintentar solo? */
export function isRetryableStoryUploadError(error: unknown): boolean {
  if (error && typeof error === "object") {
    const flagged = (error as { retryable?: unknown }).retryable;
    if (typeof flagged === "boolean") return flagged;
  }
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (/sesi[oó]n|permiso|demasiado pesado|ya no est[aá] disponible/i.test(message)) return false;
  const status = message.match(/\((\d{3})\)/)?.[1];
  if (status) return Number(status) >= 500 || Number(status) === 429 || Number(status) === 408;
  return NETWORK_PATTERN.test(message);
}

export async function retryTransient<T>(
  operation: () => Promise<T>,
  options: {
    delaysMs?: number[];
    isRetryable?: (error: unknown) => boolean;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<T> {
  const delays = options.delaysMs ?? [800, 2500, 6000];
  const isRetryable = options.isRetryable ?? isRetryableStoryUploadError;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let attempt = 0;
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= delays.length || !isRetryable(error)) throw error;
      await sleep(delays[attempt]);
      attempt += 1;
    }
  }
}
