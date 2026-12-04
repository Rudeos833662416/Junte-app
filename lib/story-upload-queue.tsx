import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isRetryableStoryUploadError } from "./storage-errors";

export type StoryUploadStatus = "queued" | "uploading" | "failed" | "completed";

export type StoryUploadJobInput = {
  userId: string;
  uri: string;
  mimeType: string;
  type: "image" | "video";
  caption: string;
  privacy: import("./story-privacy-settings").StoryPrivacyMode | "all_friends" | "close_friends" | "public";
  excludedUserIds?: string[];
  includedUserIds?: string[];
  trimStart?: number;
  trimEnd?: number | null;
  isMuted?: boolean;
  overlayText?: string | null;
};

export type StoryUploadJob = StoryUploadJobInput & {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: StoryUploadStatus;
  progress: number;
  error: string | null;
  /** true = el fallo fue transitorio (red, 5xx): se reintenta solo al volver a la app. */
  retryable?: boolean;
  /** Veces que se intentó la subida (tope para no reintentar eternamente). */
  attempts?: number;
};

/** Intentos automáticos máximos por publicación antes de pedir ayuda al usuario. */
export const MAX_AUTO_UPLOAD_ATTEMPTS = 6;

export type StoryUploadStorage = Pick<StorageAdapter, "getItem" | "setItem">;
export type StoryUploadExecutor = (
  job: StoryUploadJob,
  onProgress: (progress: number) => void,
) => Promise<void>;

type StorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

type QueueListener = () => void;
type StoryUploadQueueOptions = { storage?: StoryUploadStorage; executor?: StoryUploadExecutor };

export const STORY_UPLOAD_QUEUE_KEY = "story-upload-queue:v1";

function makeId() {
  const bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function asJob(value: unknown): StoryUploadJob | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<StoryUploadJob>;
  if (!candidate.id || !candidate.userId || !candidate.uri || !candidate.type) return null;
  return {
    ...(candidate as StoryUploadJob),
    status: candidate.status === "completed" || candidate.status === "failed" ? candidate.status : "queued",
    progress: typeof candidate.progress === "number" ? candidate.progress : 0,
    error: typeof candidate.error === "string" ? candidate.error : null,
    createdAt: candidate.createdAt ?? Date.now(),
    updatedAt: candidate.updatedAt ?? Date.now(),
  };
}

export class StoryUploadQueue {
  private readonly storage: StoryUploadStorage;
  private readonly executor: StoryUploadExecutor;
  private readonly jobs = new Map<string, StoryUploadJob>();
  private readonly listeners = new Set<QueueListener>();
  private hydrated = false;
  private hydrating: Promise<void> | null = null;
  private running = false;

  constructor(options: StoryUploadQueueOptions = {}) {
    this.storage = options.storage ?? AsyncStorage;
    this.executor = options.executor ?? defaultStoryUploadExecutor;
  }

  async hydrate() {
    if (this.hydrated) return;
    if (!this.hydrating) {
      this.hydrating = (async () => {
        try {
          const raw = await this.storage.getItem(STORY_UPLOAD_QUEUE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as unknown[];
            for (const item of parsed) {
              const job = asJob(item);
              if (job && job.status !== "completed") this.jobs.set(job.id, job);
            }
          }
        } catch {
          /* ignore corrupt queue */
        } finally {
          this.hydrated = true;
          this.hydrating = null;
          this.emit();
          void this.pump();
        }
      })();
    }
    await this.hydrating;
  }

  subscribe(listener: QueueListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  unsubscribeAll() {
    this.listeners.clear();
  }

  getSnapshot() {
    return Object.fromEntries(this.jobs) as Record<string, StoryUploadJob>;
  }

  list() {
    return [...this.jobs.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  async enqueue(input: StoryUploadJobInput) {
    await this.hydrate();
    const now = Date.now();
    const job: StoryUploadJob = { ...input, id: makeId(), createdAt: now, updatedAt: now, status: "queued", progress: 0, error: null };
    this.jobs.set(job.id, job);
    await this.persist();
    this.emit();
    void this.pump();
    return job;
  }

  async retry(id: string) {
    await this.hydrate();
    const job = this.jobs.get(id);
    if (!job || job.status !== "failed") return;
    job.status = "queued";
    job.error = null;
    job.progress = 0;
    job.updatedAt = Date.now();
    await this.persist();
    this.emit();
    void this.pump();
  }

  /**
   * Reencola, sin intervención del usuario, los envíos que fallaron por un motivo transitorio
   * (sin red, 5xx, tiempo agotado). Devuelve cuántos reencoló. Los fallos que requieren elegir
   * de nuevo el archivo (retryable === false) no se tocan.
   */
  async retryRetryable() {
    await this.hydrate();
    let requeued = 0;
    for (const job of this.jobs.values()) {
      if (job.status !== "failed" || job.retryable !== true) continue;
      if ((job.attempts ?? 0) >= MAX_AUTO_UPLOAD_ATTEMPTS) continue;
      job.status = "queued";
      job.error = null;
      job.progress = 0;
      job.updatedAt = Date.now();
      requeued += 1;
    }
    if (requeued) {
      await this.persist();
      this.emit();
      void this.pump();
    }
    return requeued;
  }

  async remove(id: string) {
    await this.hydrate();
    const job = this.jobs.get(id);
    this.jobs.delete(id);
    await this.persist();
    this.emit();
    if (job) {
      // Descartar un envío también borra su copia temporal (best-effort).
      try {
        const { removeStagedStoryMedia } = await import("./story-media-staging");
        await removeStagedStoryMedia(job.uri);
      } catch {
        /* la limpieza por antigüedad la recogerá */
      }
    }
  }

  async waitForIdle() {
    while (this.running) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  resume() {
    void this.pump();
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private async persist() {
    await this.storage.setItem(STORY_UPLOAD_QUEUE_KEY, JSON.stringify([...this.jobs.values()]));
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      await this.hydrate();
      while (true) {
        const next = this.list().find((job) => job.status === "queued");
        if (!next) break;
        next.status = "uploading";
        next.attempts = (next.attempts ?? 0) + 1;
        next.updatedAt = Date.now();
        await this.persist();
        this.emit();
        try {
          await this.executor(next, (progress) => {
            const current = this.jobs.get(next.id);
            if (!current) return;
            current.progress = Math.max(0, Math.min(1, progress));
            current.updatedAt = Date.now();
            this.emit();
          });
          next.status = "completed";
          next.progress = 1;
          next.error = null;
          next.retryable = false;
          next.updatedAt = Date.now();
        } catch (error) {
          next.status = "failed";
          next.error = error instanceof Error ? error.message : "Error al subir";
          next.retryable = isRetryableStoryUploadError(error);
          next.updatedAt = Date.now();
        }
        await this.persist();
        this.emit();
      }
    } finally {
      this.running = false;
    }
  }
}

async function defaultStoryUploadExecutor(job: StoryUploadJob, onProgress: (progress: number) => void) {
  const { processStoryUpload } = await import("@/lib/story-upload-processor");
  await processStoryUpload(job, onProgress);
}

const StoryUploadQueueContext = createContext<StoryUploadQueue | null>(null);

export function StoryUploadQueueProvider({ children }: { children: ReactNode }) {
  const [queue] = useState(() => new StoryUploadQueue());
  useEffect(() => {
    let cancelled = false;
    let removeListener: (() => void) | undefined;
    // Al abrir la app y cada vez que vuelve a primer plano se reintentan solos los envíos que
    // fallaron por red. react-native se importa aquí (no arriba) para que la cola siga siendo
    // importable desde los tests sin el runtime nativo.
    void queue.hydrate().then(() => queue.retryRetryable());
    void import("react-native").then(({ AppState }) => {
      if (cancelled) return;
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void queue.retryRetryable();
      });
      removeListener = () => subscription.remove();
    });
    return () => {
      cancelled = true;
      removeListener?.();
    };
  }, [queue]);
  return <StoryUploadQueueContext.Provider value={queue}>{children}</StoryUploadQueueContext.Provider>;
}

export function useStoryUploadQueue() {
  const queue = useContext(StoryUploadQueueContext);
  if (!queue) throw new Error("useStoryUploadQueue must be used within StoryUploadQueueProvider");
  const [, setTick] = useState(0);
  useEffect(() => queue.subscribe(() => setTick((value) => value + 1)), [queue]);
  return {
    jobs: queue.list(),
    enqueue: (input: StoryUploadJobInput) => queue.enqueue(input),
    retry: (id: string) => queue.retry(id),
    retryRetryable: () => queue.retryRetryable(),
    remove: (id: string) => queue.remove(id),
    list: () => queue.list(),
  };
}
