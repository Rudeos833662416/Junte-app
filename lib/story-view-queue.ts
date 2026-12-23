import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY_PREFIX = "junta2:story-pending-views:v1:";
/** Un Estado dura 24 h: después ya no hay vista que registrar. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Rechazos del servidor (no fallos de red) antes de abandonar. */
const MAX_REJECTIONS = 6;

export type StoryViewError = { code?: string | null; message?: string } | null;
export type StoryViewRunner = (userId: string, storyId: number) => Promise<StoryViewError>;
type ViewStorage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
type PendingView = { storyId: number; at: number; rejections: number };

async function defaultRunner(userId: string, storyId: number): Promise<StoryViewError> {
  try {
    const { supabase } = await import("./supabase");
    const { error } = await supabase.from("story_views").insert({ story_id: storyId, viewer_id: userId });
    return error ? { code: error.code, message: error.message } : null;
  } catch (error) {
    return { code: null, message: error instanceof Error ? error.message : "network" };
  }
}

/** Vistas pendientes de llegar al autor. Antes un fallo solo dejaba un aviso en consola y la vista se perdía. */
export class StoryViewQueue {
  private readonly pendingByUser = new Map<string, Map<number, PendingView>>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly flushing = new Map<string, Promise<void>>();
  private readonly confirmed = new Set<string>();

  constructor(
    private readonly storage: ViewStorage = AsyncStorage,
    private readonly runner: StoryViewRunner = defaultRunner,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private views(userId: string) {
    let views = this.pendingByUser.get(userId);
    if (!views) this.pendingByUser.set(userId, (views = new Map()));
    return views;
  }

  private load(userId: string) {
    let promise = this.loading.get(userId);
    if (!promise) {
      promise = (async () => {
        try {
          const raw = await this.storage.getItem(`${KEY_PREFIX}${userId}`);
          for (const item of raw ? (JSON.parse(raw) as PendingView[]) : []) {
            if (item?.storyId > 0 && !this.views(userId).has(item.storyId)) this.views(userId).set(item.storyId, item);
          }
        } catch {
          /* un snapshot corrupto no debe impedir registrar vistas nuevas */
        }
      })();
      this.loading.set(userId, promise);
    }
    return promise;
  }

  private async persist(userId: string) {
    await this.storage.setItem(`${KEY_PREFIX}${userId}`, JSON.stringify([...this.views(userId).values()])).catch(() => undefined);
  }

  pending(userId: string) {
    return [...this.views(userId).keys()];
  }

  async record(userId: string, storyId: number) {
    if (storyId <= 0 || this.confirmed.has(`${userId}:${storyId}`)) return;
    await this.load(userId);
    if (!this.views(userId).has(storyId)) {
      this.views(userId).set(storyId, { storyId, at: this.now(), rejections: 0 });
      await this.persist(userId);
    }
    await this.flush(userId);
  }

  async flush(userId: string): Promise<void> {
    const running = this.flushing.get(userId);
    if (running) {
      await running;
      if (!this.views(userId).size) return;
    }
    if (this.flushing.has(userId)) return this.flushing.get(userId);
    const promise = this.run(userId).finally(() => this.flushing.delete(userId));
    this.flushing.set(userId, promise);
    return promise;
  }

  private async run(userId: string) {
    await this.load(userId);
    const views = this.views(userId);
    if (!views.size) return;
    for (const view of [...views.values()]) {
      if (this.now() - view.at > MAX_AGE_MS) {
        views.delete(view.storyId);
        continue;
      }
      const error = await this.runner(userId, view.storyId);
      // 23505: ya constaba. 23503: el Estado se borró.
      if (!error || error.code === "23505" || error.code === "23503") {
        views.delete(view.storyId);
        this.confirmed.add(`${userId}:${view.storyId}`);
      } else if (error.code) {
        view.rejections += 1;
        console.warn("[stories] vista rechazada:", view.storyId, error.code, error.message);
        if (view.rejections >= MAX_REJECTIONS) views.delete(view.storyId);
      } else {
        break; // sin red: se conserva todo para el siguiente intento
      }
    }
    await this.persist(userId);
  }
}

export const storyViewQueue = new StoryViewQueue();
