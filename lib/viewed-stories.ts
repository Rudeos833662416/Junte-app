import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";

/** Fuente única de "Estados vistos": Inicio, Estados y Amigos leen y escriben aquí. */
let scope: string | null = null;
let ids: Set<number> = new Set();
const listeners = new Set<() => void>();

const keyFor = (userId: string) => `stories-viewed:${userId}`;
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => ids;

function persist() {
  if (!scope) return;
  void AsyncStorage.setItem(keyFor(scope), JSON.stringify([...ids].slice(-1000))).catch(() => undefined);
}

function merge(next: number[]) {
  const fresh = next.filter((id) => !ids.has(id));
  if (fresh.length === 0) return;
  ids = new Set([...ids, ...fresh]);
  emit();
}

export async function hydrateViewedStories(userId: string) {
  if (scope !== userId) {
    scope = userId;
    ids = new Set();
    emit();
  }
  try {
    const [stored, result] = await Promise.all([
      AsyncStorage.getItem(keyFor(userId)),
      supabase.from("story_views").select("story_id").eq("viewer_id", userId).order("story_id", { ascending: false }).limit(1000),
    ]);
    if (scope !== userId) return;
    let local: number[] = [];
    try {
      local = stored ? (JSON.parse(stored) as number[]) : [];
    } catch {
      local = [];
    }
    merge([...local, ...(result.data?.map((row) => row.story_id) ?? [])]);
    persist();
  } catch {
    // Sin red se conserva lo que ya hay en memoria.
  }
}

export function markStoryViewed(storyId: number) {
  if (storyId <= 0 || ids.has(storyId)) return;
  ids = new Set(ids).add(storyId);
  emit();
  persist();
}

export function useViewedStoryIds(userId: string | undefined) {
  useEffect(() => {
    if (userId) void hydrateViewedStories(userId);
  }, [userId]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
