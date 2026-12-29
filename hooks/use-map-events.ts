import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import type { MapEvent } from "@/lib/map-events";
import { fetchMapEvents } from "@/lib/map-events-api";
import { createDebouncedHandler, createRealtimeManager } from "@/lib/realtime-manager";

/** Eventos vigentes: se leen al enfocar el mapa y se actualizan en vivo mientras está abierto. */
export function useMapEvents(userId: string | undefined) {
  const [events, setEvents] = useState<MapEvent[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let disposed = false;
      // Sin red se conservan los que ya estaban; el mapa nunca depende de esta lista.
      const load = () => void fetchMapEvents().then((next) => {
        if (!disposed) setEvents(next);
      }).catch((error) => console.warn("Map events unavailable:", error));
      load();
      const reloadSoon = createDebouncedHandler(load, 400);
      const manager = createRealtimeManager(`map-events:${userId}`);
      manager.onPostgresChanges({ event: "*", schema: "public", table: "map_events" }, reloadSoon);
      void manager.subscribe();
      return () => {
        disposed = true;
        reloadSoon.cancel();
        void manager.unsubscribe();
      };
    }, [userId]),
  );
  return events;
}
