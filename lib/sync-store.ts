import AsyncStorage from "@react-native-async-storage/async-storage";

export type SyncStorage = Pick<StorageAdapter, "getItem" | "setItem" | "removeItem">;
type StorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

type PersistedSyncSnapshot<T> = { items: T[]; cursor: string | null };

type MergeOptions = { deletedKeys?: readonly string[] };

export function mergeIncremental<T>(
  existing: readonly T[],
  incoming: readonly T[],
  keySelector: (item: T) => string,
  deletedKeys: readonly string[] = [],
) {
  const deleted = new Set(deletedKeys);
  const byKey = new Map<string, T>();
  for (const item of existing) {
    const key = keySelector(item);
    if (!deleted.has(key)) byKey.set(key, item);
  }
  for (const item of incoming) byKey.set(keySelector(item), item);
  return [...byKey.values()];
}

export class SyncStore<T> {
  private readonly storage: SyncStorage;
  private readonly storageKey: string;
  private items: T[] = [];
  private cursor: string | null = null;
  private hydrated = false;

  constructor(options: { userId: string; entity: string; storage?: SyncStorage }) {
    if (!options.userId.trim() || !options.entity.trim()) throw new Error("SyncStore necesita userId y entity.");
    this.storage = options.storage ?? AsyncStorage;
    this.storageKey = `junta2:sync:v1:${encodeURIComponent(options.userId)}:${encodeURIComponent(options.entity)}`;
  }

  async hydrate() {
    if (this.hydrated) return;
    this.hydrated = true;
    try {
      const raw = await this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedSyncSnapshot<T>>;
      this.items = Array.isArray(parsed.items) ? parsed.items : [];
      this.cursor = typeof parsed.cursor === "string" ? parsed.cursor : null;
    } catch {
      this.items = [];
      this.cursor = null;
    }
  }

  getItems() {
    return [...this.items];
  }

  getCursor() {
    return this.cursor;
  }

  async replace(items: readonly T[], cursor: string | null = this.cursor) {
    this.items = [...items];
    this.cursor = cursor;
    await this.persist();
  }

  async merge(incoming: readonly T[], keySelector: (item: T) => string, cursor?: string | null, options: MergeOptions = {}) {
    this.items = mergeIncremental(this.items, incoming, keySelector, options.deletedKeys ?? []);
    if (cursor !== undefined) this.cursor = cursor;
    await this.persist();
    return this.getItems();
  }

  async invalidate(keys: readonly string[], keySelector: (item: T) => string) {
    const invalidated = new Set(keys);
    this.items = this.items.filter((item) => !invalidated.has(keySelector(item)));
    await this.persist();
  }

  async clear() {
    this.items = [];
    this.cursor = null;
    await this.storage.removeItem(this.storageKey);
  }

  private async persist() {
    const snapshot: PersistedSyncSnapshot<T> = { items: this.items, cursor: this.cursor };
    await this.storage.setItem(this.storageKey, JSON.stringify(snapshot));
  }
}
