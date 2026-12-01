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
  venueId?: number;
  venueName?: string;
};

export type AdminVenueAnchor = {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
};

export type SpreadMarker<T extends MapPoint> = T & {
  trueLatitude: number;
  trueLongitude: number;
  spreadIndex: number;
  spreadGroupSize: number;
};

export const HOT_ZONE_RADIUS_METERS = 25;
export const HOT_ZONE_MIN_COUNT = 3;
export const MARKER_STACK_THRESHOLD_METERS = 6;
export const MARKER_SPREAD_RADIUS_DEG = 0.00009;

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

export function computeAdminVenueHotZones(
  adminVenues: AdminVenueAnchor[],
  brindisPoints: MapPoint[],
  radiusMeters: number = HOT_ZONE_RADIUS_METERS,
  minCount: number = HOT_ZONE_MIN_COUNT,
): HotZoneCluster[] {
  const venues = adminVenues.filter((v) => Number.isFinite(v.latitude) && Number.isFinite(v.longitude));
  const points = brindisPoints.filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  if (!venues.length || points.length < minCount) return [];

  const zones: HotZoneCluster[] = [];
  for (const venue of venues) {
    const members = points.filter((p) => haversineMeters(venue, p) <= radiusMeters);
    if (members.length < minCount) continue;
    zones.push({
      count: members.length,
      center: { latitude: venue.latitude, longitude: venue.longitude },
      radiusMeters,
      memberIds: members.map((m) => m.id),
      venueId: venue.id,
      venueName: venue.name,
    });
  }
  zones.sort((a, b) => b.count - a.count);
  return zones;
}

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

export function spreadNearbyMarkers<T extends MapPoint>(
  markers: T[],
  options?: {
    stackThresholdMeters?: number;
    spreadRadiusDeg?: number;
  },
): SpreadMarker<T>[] {
  const threshold = options?.stackThresholdMeters ?? MARKER_STACK_THRESHOLD_METERS;
  const spreadRadius = options?.spreadRadiusDeg ?? MARKER_SPREAD_RADIUS_DEG;
  const valid = markers.filter((m) => Number.isFinite(m.latitude) && Number.isFinite(m.longitude));
  const ordered = [...valid].sort((a, b) => a.id - b.id);
  const assigned = new Array(ordered.length).fill(false);
  const result: SpreadMarker<T>[] = new Array(ordered.length);

  for (let i = 0; i < ordered.length; i++) {
    if (assigned[i]) continue;
    const seed = ordered[i];
    const groupIdxs: number[] = [i];
    for (let j = i + 1; j < ordered.length; j++) {
      if (assigned[j]) continue;
      if (haversineMeters(seed, ordered[j]) <= threshold) groupIdxs.push(j);
    }
    const size = groupIdxs.length;
    for (let g = 0; g < groupIdxs.length; g++) {
      const idx = groupIdxs[g];
      const marker = ordered[idx];
      assigned[idx] = true;
      if (size === 1) {
        result[idx] = {
          ...marker,
          trueLatitude: marker.latitude,
          trueLongitude: marker.longitude,
          spreadIndex: 0,
          spreadGroupSize: 1,
        };
      } else {
        const angle = (2 * Math.PI * g) / size - Math.PI / 2;
        const latOff = Math.cos(angle) * spreadRadius;
        const lngOff = Math.sin(angle) * spreadRadius;
        result[idx] = {
          ...marker,
          trueLatitude: marker.latitude,
          trueLongitude: marker.longitude,
          latitude: marker.latitude + latOff,
          longitude: marker.longitude + lngOff,
          spreadIndex: g,
          spreadGroupSize: size,
        };
      }
    }
  }
  return result.filter(Boolean);
}
