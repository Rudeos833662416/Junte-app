import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";
import { useAppRefresh } from "@/lib/app-refresh";

/** "me": lo bloqueé yo (puedo desbloquear). "them": me bloqueó la otra persona. */
export type BlockState = "none" | "me" | "them";
type BlockRow = { user_id: string; friend_id: string; blocked_by?: string | null };

let scope: string | null = null;
let states: ReadonlyMap<string, BlockState> = new Map();
/** Una lectura iniciada antes de bloquear/desbloquear no debe pisar el resultado. */
let version = 0;
const listeners = new Set<() => void>();

function publish(next: ReadonlyMap<string, BlockState>) {
  states = next;
  listeners.forEach((listener) => listener());
}

export function blockStatesFromRows(rows: readonly BlockRow[], userId: string): Map<string, BlockState> {
  const result = new Map<string, BlockState>();
  for (const row of rows) {
    const other = row.user_id === userId ? row.friend_id : row.user_id;
    // Los bloqueos anteriores a 0079 no guardan autor y cualquiera de los dos podía quitarlos.
    const state: BlockState = !row.blocked_by || row.blocked_by === userId ? "me" : "them";
    if (result.get(other) !== "me") result.set(other, state);
  }
  return result;
}

export async function refreshBlockStates(userId: string) {
  if (scope !== userId) {
    scope = userId;
    version += 1;
    publish(new Map());
  }
  const started = version;
  // "*" y no la columna: sigue funcionando si la base aún no tiene blocked_by.
  const { data, error } = await supabase
    .from("friendships")
    .select("*")
    .eq("status", "blocked")
    .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
  if (error || scope !== userId || started !== version) return;
  publish(blockStatesFromRows((data ?? []) as BlockRow[], userId));
}

export async function setUserBlocked(otherId: string, blocked: boolean): Promise<BlockState> {
  const { data, error } = await supabase.rpc("set_user_blocked", { p_other: otherId, p_blocked: blocked });
  if (error) throw error;
  const state = data as BlockState;
  version += 1;
  const next = new Map(states);
  if (state === "none") next.delete(otherId);
  else next.set(otherId, state);
  publish(next);
  return state;
}

export function blockErrorMessage(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  if (code === "PGRST202") return "Falta actualizar la base de datos (migración 0079).";
  if (/network|fetch/i.test(message ?? "")) return "Revisa tu conexión e inténtalo de nuevo.";
  return "No pudimos completar esta acción. Inténtalo de nuevo.";
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => states;

/** Bloqueos reales del usuario; se releen al montar, al volver a la app y al recuperar la red. */
export function useBlockStates(userId: string | undefined) {
  const { revision } = useAppRefresh();
  const refresh = useCallback(() => {
    if (userId) void refreshBlockStates(userId);
  }, [userId]);
  useEffect(refresh, [refresh, revision]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
