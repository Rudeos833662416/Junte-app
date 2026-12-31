import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Platform } from "react-native";
import type { Position } from "@/lib/home-place";
import { normalizeMapVenue, type MapVenue } from "@/lib/map-venues";
import { supabase } from "@/lib/supabase";

/** Copia que ya guarda el mapa: permite detectar el local sin conexión. */
const VENUES_CACHE_KEY = "junta2:map-venues:v1";

async function loadVenues(): Promise<MapVenue[]> {
  const { data, error } = await supabase
    .from("venues")
    .select("id, name, category, latitude, longitude, address, city, admin_photo_url, rating, opening_hours, venue_status, active_promotion")
    .neq("source", "device")
    .limit(500);
  if (!error) return data.map(normalizeMapVenue).filter((venue): venue is MapVenue => venue !== null);
  const cached: unknown = JSON.parse((await AsyncStorage.getItem(VENUES_CACHE_KEY)) ?? "[]");
  return Array.isArray(cached) ? (cached as MapVenue[]) : [];
}

/**
 * Locales administrados y posición mientras Inicio está en pantalla.
 * Nunca pide el permiso de ubicación: si aún no se dio, simplemente no hay posición.
 * `retryKey` vuelve a comprobarlo, por ejemplo después de brindar.
 */
export function useHomePlace(userId: string | undefined, retryKey: unknown) {
  const [venues, setVenues] = useState<MapVenue[]>([]);
  const [position, setPosition] = useState<Position | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!userId || Platform.OS === "web") return;
      let disposed = false;
      let watcher: Location.LocationSubscription | null = null;
      const apply = ({ coords }: Location.LocationObject) => {
        if (!disposed) setPosition({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy });
      };
      void loadVenues().then((next) => {
        if (!disposed) setVenues(next);
      }).catch((error) => console.warn("Home venues unavailable:", error));
      void (async () => {
        const permission = await Location.getForegroundPermissionsAsync();
        if (disposed || !permission.granted) return;
        const last = await Location.getLastKnownPositionAsync({ maxAge: 120_000 });
        if (last) apply(last);
        if (disposed) return;
        const started = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 15, timeInterval: 15_000 }, apply);
        if (disposed) started.remove();
        else watcher = started;
      })().catch((error) => console.warn("Home location unavailable:", error));
      return () => {
        disposed = true;
        watcher?.remove();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- retryKey fuerza a comprobar de nuevo el permiso
    }, [userId, retryKey]),
  );

  return { venues, position };
}
