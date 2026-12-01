import { supabase } from "@/lib/supabase";

export type FriendCheckinMarker = {
  id: number;
  userId: string;
  name: string;
  venueName: string;
  latitude: number;
  longitude: number;
  createdAt: string;
};

export type MapActivity = {
  totalCount: number;
  hotZoneCount: number;
  hotZoneRadius: number;
  center: { latitude: number; longitude: number } | null;
  markers: FriendCheckinMarker[];
};

export type HotZoneCluster = {
  count: number;
  center: { latitude: number; longitude: number };
  radiusMeters: number;
  memberIds: number[];
};

export const HOT_ZONE_RADIUS_METERS = 25;
export const HOT_ZONE_MIN_COUNT = 3;

type ActivityMarkerRow = {
  id: number;
  user_id: string;
  name?: string | null;
  venue_name?: string | null;
  latitude: number;
  longitude: number;
  created_at: string;
};

type ActivityPayload = {
  total_count?: number;
  hot_zone_count?: number;
  hot_zone_radius?: number;
  center_latitude?: number | null;
  center_longitude?: number | null;
  markers?: ActivityMarkerRow[];
};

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

export function computeHotZoneCluster(
  points: Array<{ id: number; latitude: number; longitude: number }>,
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

export function filterFriendBrindisMarkers(
  markers: FriendCheckinMarker[],
  options?: { excludeUserId?: string | null },
): FriendCheckinMarker[] {
  return markers.filter((marker) => {
    if (!Number.isFinite(marker.latitude) || !Number.isFinite(marker.longitude)) return false;
    if (options?.excludeUserId && marker.userId === options.excludeUserId) return false;
    return Boolean(marker.userId) && Boolean(marker.name);
  });
}

function mapActivityRows(payload: ActivityPayload): FriendCheckinMarker[] {
  return (payload.markers ?? [])
    .filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude))
    .map((row) => ({
      id: row.id,
      userId: row.user_id,
      name: row.name?.trim() || "Amigo",
      venueName: row.venue_name?.trim() || "Lugar compartido",
      latitude: row.latitude,
      longitude: row.longitude,
      createdAt: row.created_at,
    }));
}

export async function fetchMapActivity(): Promise<MapActivity> {
  const { data, error } = await supabase.rpc("get_map_activity");
  if (error) throw error;

  const payload = (data ?? {}) as ActivityPayload;
  const markers = mapActivityRows(payload);
  const cluster = computeHotZoneCluster(markers);
  const serverCenter =
    Number.isFinite(payload.center_latitude) && Number.isFinite(payload.center_longitude)
      ? { latitude: Number(payload.center_latitude), longitude: Number(payload.center_longitude) }
      : null;

  return {
    totalCount: Math.max(0, Number(payload.total_count ?? markers.length)),
    hotZoneCount: cluster?.count ?? 0,
    hotZoneRadius: cluster?.radiusMeters ?? HOT_ZONE_RADIUS_METERS,
    center: cluster?.center ?? (cluster ? serverCenter : null),
    markers,
  };
}

export async function fetchFriendCheckinMarkers(userId: string): Promise<FriendCheckinMarker[]> {
  const activity = await fetchMapActivity();
  return filterFriendBrindisMarkers(activity.markers, { excludeUserId: userId });
}
