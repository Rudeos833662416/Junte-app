import type { StoryItem } from "./stories-store";
import { MAX_AUTO_UPLOAD_ATTEMPTS, STORY_LIFETIME_MS, type StoryUploadJob } from "./story-upload-queue";

/**
 * Continuidad de un Estado que se está publicando: cuando el servidor devuelve la fila definitiva,
 * el visor sigue usando la clave temporal y el archivo local, así no se cierra ni reinicia el tiempo.
 */
export type StoryAlias = { key: number; localUri: string | null };
export type StoryAliases = ReadonlyMap<number, StoryAlias>;

export function storyKey(story: Pick<StoryItem, "id">, aliases: StoryAliases) {
  return aliases.get(story.id)?.key ?? story.id;
}

export function storyMediaUri(story: Pick<StoryItem, "id" | "media_url">, aliases: StoryAliases) {
  return aliases.get(story.id)?.localUri ?? story.media_url;
}

type Reconciliation = { remaining: StoryItem[]; matched: Map<number, StoryAlias> };

const MATCH_WINDOW_MS = 10 * 60 * 1000;

/** Empareja cada publicación local con su fila real: por client_id y, si no se conoce, por contenido. */
export function reconcileOptimisticStories(
  optimistic: readonly StoryItem[],
  real: readonly StoryItem[],
  jobIdFor: (storyId: number) => string | undefined,
  isLive: (jobId: string) => boolean,
  now: number,
  maxAgeMs: number,
): Reconciliation {
  const unmatched = new Map(real.map((story) => [story.id, story]));
  const matched = new Map<number, StoryAlias>();
  const take = (item: StoryItem, match: StoryItem) => {
    unmatched.delete(match.id);
    matched.set(match.id, { key: item.id, localUri: item.media_url });
  };
  // Primero las identificadas, para que una coincidencia aproximada no les quite su fila.
  const exact = new Set<number>();
  for (const item of optimistic) {
    const jobId = jobIdFor(item.id);
    const match = jobId ? [...unmatched.values()].find((story) => story.client_id === jobId) : undefined;
    if (match) {
      take(item, match);
      exact.add(item.id);
    }
  }
  const remaining = optimistic.filter((item) => {
    if (exact.has(item.id)) return false;
    const jobId = jobIdFor(item.id);
    if (jobId && isLive(jobId)) return true;
    if (now - new Date(item.created_at).getTime() > maxAgeMs) return false;
    const match = [...unmatched.values()].find((story) =>
      !(jobId && story.client_id)
      && story.media_type === item.media_type
      && story.caption === item.caption
      && (story.media_type !== "text" || (story.text_content === item.text_content && story.text_background_color === item.text_background_color))
      && Math.abs(new Date(story.created_at).getTime() - new Date(item.created_at).getTime()) < MATCH_WINDOW_MS);
    if (!match) return true;
    take(item, match);
    return false;
  });
  return { remaining, matched };
}

/** Falló por la red y la cola lo reintentará sola: para el usuario está pendiente, no fallido. */
export function isWaitingForNetwork(job: Pick<StoryUploadJob, "status" | "retryable" | "attempts"> & { createdAt?: number }) {
  if (job.createdAt && Date.now() - job.createdAt >= STORY_LIFETIME_MS) return false;
  return job.status === "failed" && job.retryable === true && (job.attempts ?? 0) < MAX_AUTO_UPLOAD_ATTEMPTS;
}

/** Texto de la insignia del visor para un Estado sin id definitivo. */
export function publishingLabel(job: Pick<StoryUploadJob, "status" | "progress" | "retryable" | "attempts"> & { createdAt?: number } | undefined) {
  if (!job) return "Subiendo…";
  if (job.status === "queued" || isWaitingForNetwork(job)) return "Pendiente · esperando internet";
  if (job.status === "failed") return "No se pudo publicar";
  if (job.status === "completed") return "Subiendo… 100%";
  return `Subiendo… ${Math.round(Math.min(1, Math.max(0, job.progress)) * 100)}%`;
}
