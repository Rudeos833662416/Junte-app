import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isRetryableStoryUploadError } from "./storage-errors";

export type StoryUploadStatus = "queued" | "uploading" | "failed" | "completed";

export type StoryUploadJobInput = {
  userId: string;
  /** Ruta local del medio. Vacía para Estados de solo texto. */
  uri: string;
  mimeType: string;
  type: "image" | "video" | "text";
  caption: string;
  privacy: import("./story-privacy-settings").StoryPrivacyMode | "all_friends" | "close_friends" | "public";
  excludedUserIds?: string[];
  includedUserIds?: string[];
  trimStart?: number;
  trimEnd?: number | null;
  isMuted?: boolean;
  /** Texto superpuesto (vídeo) o contenido del Estado (type "text"). */
  overlayText?: string | null;
  textBackgroundColor?: string | null;
  textFontFamily?: string | null;
};

export type StoryUploadJob = StoryUploadJobInput & {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: StoryUploadStatus;
  progress: number;
  error: string | null;
  /** true = el fallo fue transitorio (red, 5xx): se reintenta solo al volver a la app o la conexión. */
  retryable?: boolean;
  /** Veces que se intentó la subida (tope para no reintentar eternamente). */
  attempts?: number;
};

/** Intentos automáticos máximos por publicación antes de pedir ayuda al usuario. */
export const MAX_AUTO_UPLOAD_ATTEMPTS = 6;
/** Cada cuánto se reintentan los envíos pendientes con la app abierta. */
const NETWORK_RETRY_INTERVAL_MS = 30_000;
/** Un Estado dura 24 h desde que se crea; un envío más viejo ya no tiene sentido publicarlo. */
export const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** Dos envíos idénticos dentro de esta ventana se consideran un doble toque. */
export const DUPLICATE_ENQUEUE_WINDOW_MS = 4000;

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
type StoryUploadQueueOptions = {
  storage?: StoryUploadStorage;
  executor?: StoryUploadExecutor;
  /**
   * Sondeo de conectividad. Si devuelve true la cola NO intenta subir (los envíos quedan "en cola"
   * sin gastar intentos) hasta que se llame a resume()/retryRetryable() al recuperar la red.
   */
  isOffline?: () => Promise<boolean>;
  now?: () => number;
  /** El envío se descartó mientras terminaba de subirse: hay que retirar lo que llegó a publicarse. */
  onDiscardedAfterUpload?: (job: StoryUploadJob) => Promise<void>;
};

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
  if (!candidate.id || !candidate.userId || !candidate.type) return null;
  if (candidate.type !== "text" && !candidate.uri) return null;
  return {
    ...(candidate as StoryUploadJob),
    uri: candidate.uri ?? "",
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
  private readonly isOffline?: () => Promise<boolean>;
  private readonly now: () => number;
  private readonly onDiscardedAfterUpload: (job: StoryUploadJob) => Promise<void>;
  private readonly jobs = new Map<string, StoryUploadJob>();
  private readonly listeners = new Set<QueueListener>();
  private hydrated = false;
  private hydrating: Promise<void> | null = null;
  private running = false;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(options: StoryUploadQueueOptions = {}) {
    this.storage = options.storage ?? AsyncStorage;
    this.executor = options.executor ?? defaultStoryUploadExecutor;
    this.isOffline = options.isOffline;
    this.now = options.now ?? (() => Date.now());
    this.onDiscardedAfterUpload = options.onDiscardedAfterUpload ?? removePublishedStory;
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
    const now = this.now();
    // Doble toque: un envío idéntico y todavía vivo dentro de la ventana devuelve el existente.
    const duplicate = this.list().find((job) =>
      (job.status === "queued" || job.status === "uploading")
      && job.userId === input.userId
      && job.type === input.type
      && job.uri === input.uri
      && job.caption === input.caption
      && (job.overlayText ?? null) === (input.overlayText ?? null)
      && now - job.createdAt < DUPLICATE_ENQUEUE_WINDOW_MS);
    if (duplicate) return duplicate;
    const job: StoryUploadJob = { ...input, id: makeId(), createdAt: now, updatedAt: now, status: "queued", progress: 0, error: null };
    this.jobs.set(job.id, job);
    await this.persist();
    this.emit();
    void this.pump();
    return job;
  }

  /** Reintento manual: reinicia los intentos y, si el envío ya venció, lo trata como nuevo. */
  async retry(id: string) {
    await this.hydrate();
    const job = this.jobs.get(id);
    if (!job || job.status !== "failed") return;
    job.status = "queued";
    job.error = null;
    job.progress = 0;
    job.attempts = 0;
    if (this.isExpired(job)) job.createdAt = this.now();
    job.updatedAt = this.now();
    await this.persist();
    this.emit();
    void this.pump();
  }

  /**
   * Reencola, sin intervención del usuario, los envíos que fallaron por un motivo transitorio
   * (sin red, 5xx, tiempo agotado). Devuelve cuántos reencoló. Los fallos que requieren elegir
   * de nuevo el archivo (retryable === false) y los vencidos no se tocan.
   */
  async retryRetryable({ connectionRecovered = false }: { connectionRecovered?: boolean } = {}) {
    await this.hydrate();
    let requeued = 0;
    for (const job of this.jobs.values()) {
      if (job.status !== "failed" || job.retryable !== true) continue;
      // Los intentos gastados con mala señal no cuentan cuando vuelve internet.
      if (connectionRecovered) job.attempts = 0;
      if ((job.attempts ?? 0) >= MAX_AUTO_UPLOAD_ATTEMPTS) continue;
      if (this.isExpired(job)) continue;
      job.status = "queued";
      job.error = null;
      job.progress = 0;
      job.updatedAt = this.now();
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
    if (job && job.uri) {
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

  /** URIs que ningún proceso de limpieza debe borrar (envíos vivos o pendientes de reintento). */
  getProtectedUris() {
    return this.list().filter((job) => job.uri && job.status !== "completed").map((job) => job.uri);
  }

  private isExpired(job: StoryUploadJob) {
    return this.now() - job.createdAt >= STORY_LIFETIME_MS;
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  /** Escrituras en serie: dos persist() concurrentes nunca se pisan ni invierten su orden. */
  private persist() {
    const run = () => this.storage.setItem(STORY_UPLOAD_QUEUE_KEY, JSON.stringify([...this.jobs.values()]));
    const next = this.persistChain.then(run, run);
    this.persistChain = next.catch(() => undefined);
    return next;
  }

  private async offlineNow() {
    if (!this.isOffline) return false;
    try {
      return await this.isOffline();
    } catch {
      return false;
    }
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      await this.hydrate();
      while (true) {
        const next = this.list().find((job) => job.status === "queued");
        if (!next) break;
        if (this.isExpired(next)) {
          next.status = "failed";
          // No se reencola solo (retryRetryable descarta los vencidos), pero se puede publicar a mano como nuevo.
          next.retryable = true;
          next.error = "Pasaron 24 horas sin internet. Toca Reintentar para publicarlo ahora.";
          next.updatedAt = this.now();
          await this.persist();
          this.emit();
          continue;
        }
        // Sin conexión no se intenta: el envío queda "en cola" sin gastar intentos ni entrar en bucle.
        if (this.isOffline && (await this.offlineNow())) break;
        next.status = "uploading";
        next.attempts = (next.attempts ?? 0) + 1;
        next.updatedAt = this.now();
        await this.persist();
        this.emit();
        try {
          await this.executor(next, (progress) => {
            const current = this.jobs.get(next.id);
            if (!current) return;
            current.progress = Math.max(0, Math.min(1, progress));
            current.updatedAt = this.now();
            this.emit();
          });
          if (!this.jobs.has(next.id)) {
            // Descartado mientras se subía.
            await this.onDiscardedAfterUpload(next).catch((error: unknown) => console.warn("[stories] no se pudo retirar un envío descartado:", error));
            continue;
          }
          next.status = "completed";
          next.progress = 1;
          next.error = null;
          next.retryable = false;
          next.updatedAt = this.now();
        } catch (error) {
          if (!this.jobs.has(next.id)) continue;
          if (isRetryableStoryUploadError(error) && (await this.offlineNow())) {
            // Se perdió la red durante el envío: vuelve a la cola sin contar el intento.
            next.status = "queued";
            next.attempts = Math.max(0, (next.attempts ?? 1) - 1);
            next.progress = 0;
            next.error = null;
            next.updatedAt = this.now();
            await this.persist();
            this.emit();
            break;
          }
          next.status = "failed";
          next.error = error instanceof Error ? error.message : "Error al subir";
          next.retryable = isRetryableStoryUploadError(error);
          next.updatedAt = this.now();
        }
        await this.persist();
        this.emit();
      }
    } finally {
      this.running = false;
    }
  }
}

async function removePublishedStory(job: StoryUploadJob) {
  const { supabase } = await import("./supabase");
  const { error } = await supabase.from("stories").delete().eq("client_id", job.id).eq("user_id", job.userId);
  if (error) throw error;
}

async function defaultStoryUploadExecutor(job: StoryUploadJob, onProgress: (progress: number) => void) {
  const { processStoryUpload } = await import("@/lib/story-upload-processor");
  await processStoryUpload(job, onProgress);
}

async function probeOffline() {
  const { getNetworkState } = await import("./network-state");
  return (await getNetworkState()) === "offline";
}

const StoryUploadQueueContext = createContext<StoryUploadQueue | null>(null);

export function StoryUploadQueueProvider({ children }: { children: ReactNode }) {
  const [queue] = useState(() => new StoryUploadQueue({ isOffline: probeOffline }));
  useEffect(() => {
    let cancelled = false;
    let removeAppState: (() => void) | undefined;
    let removeNetwork: (() => void) | undefined;
    // Al abrir la app, al volver a primer plano y al recuperar la conexión se reintentan solos los
    // envíos que fallaron por red. Los imports dinámicos mantienen la cola importable desde los
    // tests sin el runtime nativo.
    void queue.hydrate().then(() => queue.retryRetryable());
    void import("react-native").then(({ AppState }) => {
      if (cancelled) return;
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void queue.retryRetryable().then(() => queue.resume());
      });
      removeAppState = () => subscription.remove();
    });
    void import("./network-state").then(({ subscribeNetworkState }) => {
      if (cancelled) return;
      let previous: string | null = null;
      removeNetwork = subscribeNetworkState((state) => {
        const recovered = state === "online" && previous !== "online";
        previous = state;
        if (!recovered) return;
        void import("./supabase")
          .then(({ renewSessionAfterReconnect }) => renewSessionAfterReconnect())
          .catch(() => undefined)
          .then(() => queue.retryRetryable({ connectionRecovered: true }))
          .then(() => queue.resume());
      });
    }).catch(() => undefined);
    // Con señal intermitente Android no siempre avisa del cambio de red: se vuelve a intentar cada cierto tiempo.
    const retryTimer = setInterval(() => {
      if (queue.list().some((job) => job.status === "queued" || job.status === "failed")) {
        void queue.retryRetryable().then(() => queue.resume());
      }
    }, NETWORK_RETRY_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(retryTimer);
      removeAppState?.();
      removeNetwork?.();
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
    getProtectedUris: () => queue.getProtectedUris(),
  };
}
