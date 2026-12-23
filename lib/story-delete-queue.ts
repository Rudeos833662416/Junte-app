import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY_PREFIX = "junta2:story-pending-deletes:v1:";

export type StoryDeleteError = { code?: string | null; message?: string } | null;
export type StoryDeleteRunner = (storyId: number) => Promise<StoryDeleteError>;
type DeleteStorage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };

async function defaultRunner(storyId: number): Promise<StoryDeleteError> {
  try {
    const { supabase } = await import("./supabase");
    const { error } = await supabase.from("stories").delete().eq("id", storyId);
    return error ? { code: error.code, message: error.message } : null;
  } catch (error) {
    return { code: null, message: error instanceof Error ? error.message : "network" };
  }
}

export class StoryDeleteQueue {
  private readonly pendingByUser = new Map<string, Set<number>>();
  private readonly flushing = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly storage: DeleteStorage = AsyncStorage,
    private readonly runner: StoryDeleteRunner = defaultRunner,
  ) {}

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() { this.listeners.forEach((listener) => listener()); }

  private set(userId: string) {
    let ids = this.pendingByUser.get(userId);
    if (!ids) {
      ids = new Set<number>();
      this.pendingByUser.set(userId, ids);
    }
    return ids;
  }

  private async persist(userId: string) {
    await this.storage.setItem(`${KEY_PREFIX}${userId}`, JSON.stringify([...this.set(userId)])).catch(() => undefined);
  }

  async load(userId: string) {
    try {
      const raw = await this.storage.getItem(`${KEY_PREFIX}${userId}`);
      const ids = raw ? (JSON.parse(raw) as unknown[]).filter((id): id is number => typeof id === "number" && id > 0) : [];
      const pending = this.set(userId);
      ids.forEach((id) => pending.add(id));
    } catch {
      // Un snapshot corrupto no debe bloquear la pantalla.
    }
    this.emit();
  }

  pending(userId: string) { return new Set(this.set(userId)); }

  async add(userId: string, storyId: number) {
    if (storyId <= 0) return;
    this.set(userId).add(storyId);
    this.emit();
    await this.persist(userId);
  }

  async cancel(userId: string, storyId: number) {
    this.set(userId).delete(storyId);
    this.emit();
    await this.persist(userId);
  }

  async flush(userId: string): Promise<{ deleted: number[]; rejected: number[] }> {
    const result = { deleted: [] as number[], rejected: [] as number[] };
    if (this.flushing.has(userId)) return result;
    this.flushing.add(userId);
    try {
      for (const storyId of [...this.set(userId)]) {
        const error = await this.runner(storyId);
        if (!error) {
          this.set(userId).delete(storyId);
          result.deleted.push(storyId);
        } else if (error.code) {
          this.set(userId).delete(storyId);
          result.rejected.push(storyId);
        } else {
          break;
        }
        await this.persist(userId);
      }
    } finally {
      this.flushing.delete(userId);
      this.emit();
    }
    await this.persist(userId);
    return result;
  }
}

export const storyDeleteQueue = new StoryDeleteQueue();
