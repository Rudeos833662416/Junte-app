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
  private readonly flushing = new Map<string, Promise<{ deleted: number[]; rejected: number[] }>>();
  /** Borrados confirmados: una carga iniciada antes no debe volver a mostrarlos. */
  private readonly deletedByUser = new Map<string, Set<number>>();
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

  /** Pendientes y ya borrados: nada de esto debe verse aunque lo devuelva una respuesta atrasada. */
  hidden(userId: string) { return new Set([...this.set(userId), ...(this.deletedByUser.get(userId) ?? [])]); }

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
    // Si ya hay un envío en curso se espera y se repite: quien llama necesita el resultado de SU borrado.
    while (this.flushing.has(userId)) await this.flushing.get(userId);
    const promise = this.run(userId);
    this.flushing.set(userId, promise);
    try {
      return await promise;
    } finally {
      this.flushing.delete(userId);
    }
  }

  private async run(userId: string) {
    const result = { deleted: [] as number[], rejected: [] as number[] };
    try {
      for (const storyId of [...this.set(userId)]) {
        const error = await this.runner(storyId);
        if (!error) {
          this.set(userId).delete(storyId);
          result.deleted.push(storyId);
          const deleted = this.deletedByUser.get(userId) ?? new Set<number>();
          this.deletedByUser.set(userId, deleted.add(storyId));
        } else if (error.code) {
          this.set(userId).delete(storyId);
          result.rejected.push(storyId);
        } else {
          break;
        }
        await this.persist(userId);
      }
    } finally {
      this.emit();
    }
    await this.persist(userId);
    return result;
  }
}

export const storyDeleteQueue = new StoryDeleteQueue();
