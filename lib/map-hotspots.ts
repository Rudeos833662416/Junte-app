/** Utilidades puras de mapa / Brindis (sin dependencias de Supabase). */

export type MapPoint = {
  id: number;
  latitude: number;
  longitude: number;
};

export type FriendCheckinMarkerLike = {
  id: number;
  userId: string;
  name: string;
  venueName: string;
  latitude: number;
  longitude: number;
  createdAt: string;
};

export type HotZoneCluster = {
  count: number;
  center: { latitude: number; longitude: number };
  radiusMeters: number;
  memberIds: number[];
};

/** Radio de agrupación de zona caliente (metros). */
export const HOT_ZONE_RADIUS_METERS = 25;
/** Más de 2 personas → 3 o más. */
export const HOT_ZONE_MIN_COUNT = 3;

/** Distancia real en metros (Haversine). */
export function haversineMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Agrupa puntos activos: zona caliente si count > 2 dentro de `radiusMeters` (default 25 m).
 * Devuelve el cluster más denso (o null).
 */
export function computeHotZoneCluster(
  points: MapPoint[],
  radiusMeters: number = HOT_ZONE_RADIUS_METERS,
  minCount: number = HOT_ZONE_MIN_COUNT,
): HotZoneCluster | null {
  const valid = points.filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  if (valid.length < minCount) return null;

  let best: HotZoneCluster | null = null;
  for (const seed of valid) {
    const members = valid.filter((other) => haversineMeters(seed, other) <= radiusMeters);
    if (members.length < minCount) continue;
    const center = {
      latitude: members.reduce((sum, m) => sum + m.latitude, 0) / members.length,
      longitude: members.reduce((sum, m) => sum + m.longitude, 0) / members.length,
    };
    const count = members.length;
    if (!best || count > best.count) {
      const radiusVisual =
        count >= 12 ? Math.max(radiusMeters, 80) : count >= 6 ? Math.max(radiusMeters, 50) : radiusMeters;
      best = { count, center, radiusMeters: radiusVisual, memberIds: members.map((m) => m.id) };
    }
  }
  return best;
}

/** Filtra marcadores de brindis válidos; opcionalmente excluye al usuario actual. */
export function filterFriendBrindisMarkers<T extends FriendCheckinMarkerLike>(
  markers: T[],
  options?: { excludeUserId?: string | null },
): T[] {
  return markers.filter((marker) => {
    if (!Number.isFinite(marker.latitude) || !Number.isFinite(marker.longitude)) return false;
    if (options?.excludeUserId && marker.userId === options.excludeUserId) return false;
    return Boolean(marker.userId) && Boolean(marker.name);
  });
}
