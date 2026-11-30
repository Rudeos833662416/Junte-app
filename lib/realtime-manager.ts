import { supabase } from "./supabase";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

export type RealtimeClient = Pick<SupabaseClient<Database>, "channel" | "removeChannel">;
export type RealtimePayload = {
  eventType?: string;
  event_id?: string;
  new?: Record<string, unknown>;
  old?: Record<string, unknown>;
  [key: string]: unknown;
};
export type RealtimeCallback = (payload: RealtimePayload) => void;

type PostgresFilter = Record<string, unknown>;

export function createRealtimeTopic(base: string) {
  return `${base}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
}

export function realtimePayloadKey(payload: RealtimePayload) {
  const record = payload.new ?? payload.old ?? {};
  const eventId = payload.event_id ?? (typeof payload.eventId === "string" ? payload.eventId : undefined);
  if (eventId) return `event:${eventId}`;
  const id = record.id;
  if (id !== undefined && id !== null) return `record:${String(id)}:${String(record.updated_at ?? "")}`;
  return JSON.stringify(payload);
}

export function createRealtimeDeduper<T>(handler: (value: T) => void, keySelector: (value: T) => string = (value) => {
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    if (item.event_id) return `event:${String(item.event_id)}`;
    if (item.id !== undefined) return `record:${String(item.id)}:${String(item.updated_at ?? "")}`;
  }
  return JSON.stringify(value);
}) {
  const seen = new Set<string>();
  return (value: T) => {
    const key = keySelector(value);
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > 1000) seen.delete(seen.values().next().value as string);
    handler(value);
  };
}

export function createDebouncedHandler<TArgs extends unknown[]>(handler: (...args: TArgs) => void, milliseconds: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latestArgs: TArgs | null = null;
  const debounced = (...args: TArgs) => {
    latestArgs = args;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const pending = latestArgs;
      latestArgs = null;
      if (pending) handler(...pending);
    }, milliseconds);
  };
  debounced.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    latestArgs = null;
  };
  debounced.flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const pending = latestArgs;
    latestArgs = null;
    if (pending) handler(...pending);
  };
  return debounced;
}

export function createRealtimeManager(baseTopic: string, client: RealtimeClient = supabase) {
  const topic = createRealtimeTopic(baseTopic);
  const channel = client.channel(topic);
  let subscribed = false;
  let removed = false;

  const onPostgresChanges = (filter: PostgresFilter, callback: RealtimeCallback) => {
    if (subscribed || removed) throw new Error("Registra los callbacks Realtime antes de subscribe().");
    channel.on("postgres_changes", filter as never, callback as never);
    return manager;
  };

  const onPresence = (event: string, callback: RealtimeCallback) => {
    if (subscribed || removed) throw new Error("Registra los callbacks Realtime antes de subscribe().");
    channel.on("presence" as never, { event }, callback as never);
    return manager;
  };

  const onBroadcast = (event: string, callback: RealtimeCallback) => {
    if (subscribed || removed) throw new Error("Registra los callbacks Realtime antes de subscribe().");
    channel.on("broadcast", { event }, callback as never);
    return manager;
  };

  const subscribe = (callback?: (status: string) => void) => {
    if (removed) return Promise.resolve("CLOSED");
    if (subscribed) return Promise.resolve("SUBSCRIBED");
    subscribed = true;
    return new Promise<string>((resolve) => {
      void channel.subscribe((status) => {
        callback?.(status);
        if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") resolve(status);
      });
    });
  };

  const unsubscribe = async () => {
    if (removed) return;
    removed = true;
    await client.removeChannel(channel);
  };

  const manager = { channel, topic, onPostgresChanges, onPresence, onBroadcast, subscribe, unsubscribe };
  return manager;
}

export type RealtimeManager = ReturnType<typeof createRealtimeManager>;
export type { RealtimeChannel };
