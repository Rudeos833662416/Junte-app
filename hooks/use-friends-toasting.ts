import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { activeToasts, sharedCity, type ToastingFriend } from "@/lib/home-place";
import { createDebouncedHandler, createRealtimeManager } from "@/lib/realtime-manager";
import { supabase } from "@/lib/supabase";

export type ToastingFace = { id: string; name: string; avatarUrl: string | null };
type State = { rows: ToastingFriend[]; faces: ToastingFace[] };

async function fetchToasting(userId: string): Promise<State> {
  // La base de datos solo devuelve brindis de amigos aceptados que permiten verlo.
  const { data, error } = await supabase
    .from("checkins")
    .select("user_id, expires_at, venues(city)")
    .neq("user_id", userId)
    .eq("status", "active")
    .eq("is_active", true)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  const rows = activeToasts(
    data.map((row) => ({
      userId: row.user_id,
      expiresAt: row.expires_at,
      city: (row.venues as unknown as { city: string | null } | null)?.city ?? null,
    })),
    Date.now(),
  );
  if (!rows.length) return { rows, faces: [] };
  // Las fotos son un adorno: si fallan, el contador sigue siendo correcto.
  const { data: profiles } = await supabase.rpc("get_visible_profiles", { p_ids: rows.slice(0, 3).map((row) => row.userId) });
  return {
    rows,
    faces: (profiles ?? []).map((profile) => ({ id: profile.id, name: profile.name?.trim() || profile.username || "Amigo", avatarUrl: profile.avatar_url ?? null })),
  };
}

/** Amigos brindando en este momento. `null` mientras no se sabe: nunca se muestra un número sin confirmar. */
export function useFriendsToasting(userId: string | undefined) {
  const [state, setState] = useState<State | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let disposed = false;
      const load = () => void fetchToasting(userId).then((next) => {
        if (!disposed) setState(next);
      }).catch((error) => console.warn("Friends toasting unavailable:", error));
      load();
      const reloadSoon = createDebouncedHandler(load, 400);
      const manager = createRealtimeManager(`home-toasts:${userId}`);
      manager.onPostgresChanges({ event: "*", schema: "public", table: "checkins" }, reloadSoon);
      void manager.subscribe();
      return () => {
        disposed = true;
        reloadSoon.cancel();
        void manager.unsubscribe();
      };
    }, [userId]),
  );

  // Un brindis vence sin que cambie ninguna fila, así que el contador se corrige solo.
  useEffect(() => {
    const next = Math.min(...(state?.rows ?? []).map((row) => (row.expiresAt ? Date.parse(row.expiresAt) : Infinity)));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => {
      setState((current) => {
        if (!current) return current;
        const rows = activeToasts(current.rows, Date.now());
        return { rows, faces: current.faces.filter((face) => rows.some((row) => row.userId === face.id)) };
      });
    }, Math.max(0, next - Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [state]);

  return state && { count: state.rows.length, city: sharedCity(state.rows), faces: state.faces };
}
