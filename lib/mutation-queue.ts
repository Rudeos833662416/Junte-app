import AsyncStorage from "@react-native-async-storage/async-storage";

export type MutationStatus = "pending" | "synced" | "failed";
export type MutationStorage = Pick<StorageAdapter, "getItem" | "setItem" | "removeItem">;
type StorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export type MutationRecord<T = unknown> = {
  id: string;
  clientId: string;
  action: string;
  payload: T;
  status: MutationStatus;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class MutationQueue<T = unknown> {
  private readonly storage: MutationStorage;
  private readonly storageKey: string;
  private records: MutationRecord<T>[] = [];
  private hydrated = false;

  constructor(options: { userId: string; entity: string; storage?: MutationStorage }) {
    if (!options.userId.trim() || !options.entity.trim()) throw new Error("MutationQueue necesita userId y entity.");
    this.storage = options.storage ?? AsyncStorage;
    this.storageKey = `junta2:mutations:v1:${encodeURIComponent(options.userId)}:${encodeURIComponent(options.entity)}`;
  }

  async hydrate() {
    if (this.hydrated) return;
    this.hydrated = true;
    try {
      const raw = await this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      this.records = Array.isArray(parsed) ? parsed.filter((item): item is MutationRecord<T> => this.isRecord(item)) : [];
    } catch {
      this.records = [];
    }
  }

  async register(action: string, payload: T, clientId = createId("mutation")) {
    await this.hydrate();
    const existing = this.records.find((item) => item.clientId === clientId);
    if (existing) return existing;
    const now = Date.now();
    const record: MutationRecord<T> = {
      id: createId("mutation-id"),
      clientId,
      action,
      payload,
      status: "pending",
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    this.records.push(record);
    await this.persist();
    return record;
  }

  list(status?: MutationStatus) {
    return this.records.filter((item) => !status || item.status === status).map((item) => ({ ...item }));
  }

  async markSynced(id: string) {
    await this.update(id, { status: "synced", error: null });
  }

  async markFailed(id: string, error: string) {
    await this.update(id, { status: "failed", error });
  }

  async retry(id: string) {
    await this.update(id, { status: "pending", error: null });
  }

  async rollback(id: string) {
    await this.hydrate();
    this.records = this.records.filter((item) => item.id !== id && item.clientId !== id);
    await this.persist();
  }

  async clearSynced() {
    await this.hydrate();
    this.records = this.records.filter((item) => item.status !== "synced");
    await this.persist();
  }

  private async update(id: string, patch: Pick<MutationRecord<T>, "status" | "error">) {
    await this.hydrate();
    const record = this.records.find((item) => item.id === id || item.clientId === id);
    if (!record) return;
    record.status = patch.status;
    record.error = patch.error;
    record.updatedAt = Date.now();
    await this.persist();
  }

  private async persist() {
    await this.storage.setItem(this.storageKey, JSON.stringify(this.records));
  }

  private isRecord(value: unknown): value is MutationRecord<T> {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<MutationRecord<T>>;
    return typeof item.id === "string" && typeof item.clientId === "string" && typeof item.action === "string" &&
      (item.status === "pending" || item.status === "synced" || item.status === "failed");
  }
}
