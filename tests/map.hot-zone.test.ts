import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  computeAdminVenueHotZones,
  computeHotZoneCluster,
  filterFriendBrindisMarkers,
  haversineMeters,
  spreadNearbyMarkers,
  HOT_ZONE_MIN_COUNT,
  HOT_ZONE_RADIUS_METERS,
  type FriendCheckinMarkerLike,
} from "../lib/map-hotspots";

const mapSource = readFileSync(resolve(process.cwd(), "components/social-map-screen.tsx"), "utf8");
const pureSource = readFileSync(resolve(process.cwd(), "lib/map-hotspots.ts"), "utf8");

describe("Mapa: Haversine y zona caliente 25 m en locales admin", () => {
  it("mide distancia real en metros con Haversine", () => {
    const a = { latitude: 10.0, longitude: -66.0 };
    const b = { latitude: 10.0001, longitude: -66.0 };
    const meters = haversineMeters(a, b);
    expect(meters).toBeGreaterThan(10);
    expect(meters).toBeLessThan(13);
  });

  it("activa zona caliente solo con count > 2 dentro de 25 m del pin admin", () => {
    expect(HOT_ZONE_RADIUS_METERS).toBe(25);
    expect(HOT_ZONE_MIN_COUNT).toBe(3);
    const venue = { id: 100, name: "Bar Admin", latitude: 10.5, longitude: -66.9 };
    const near = [
      { id: 1, latitude: venue.latitude, longitude: venue.longitude },
      { id: 2, latitude: venue.latitude + 0.00003, longitude: venue.longitude },
      { id: 3, latitude: venue.latitude, longitude: venue.longitude + 0.00003 },
    ];
    const far = [{ id: 9, latitude: venue.latitude + 0.01, longitude: venue.longitude }];
    expect(computeAdminVenueHotZones([venue], near.slice(0, 2))).toEqual([]);
    const zones = computeAdminVenueHotZones([venue], [...near, ...far]);
    expect(zones).toHaveLength(1);
    expect(zones[0].count).toBe(3);
    expect(zones[0].venueId).toBe(100);
    expect(zones[0].center.latitude).toBe(venue.latitude);
    expect(zones[0].radiusMeters).toBe(25);
  });

  it("no activa zona si los Brindis están lejos del local admin", () => {
    const venue = { id: 1, name: "Local", latitude: 10.0, longitude: -66.0 };
    const farPeople = [
      { id: 1, latitude: 10.001, longitude: -66.0 },
      { id: 2, latitude: 10.002, longitude: -66.0 },
      { id: 3, latitude: 10.003, longitude: -66.0 },
    ];
    expect(computeAdminVenueHotZones([venue], farPeople)).toEqual([]);
  });

  it("cuenta 3 brindis en el pin del local admin", () => {
    const venue = { id: 7, name: "Bar", latitude: 10.5, longitude: -66.9 };
    const people = [
      { id: 1, latitude: venue.latitude, longitude: venue.longitude },
      { id: 2, latitude: venue.latitude, longitude: venue.longitude },
      { id: 3, latitude: venue.latitude, longitude: venue.longitude },
    ];
    const zones = computeAdminVenueHotZones([venue], people, 25, 3);
    expect(zones).toHaveLength(1);
    expect(zones[0].count).toBe(3);
  });

  it("el mapa usa hot zones ancladas a locales admin", () => {
    expect(mapSource).toContain("computeAdminVenueHotZones");
    expect(mapSource).toContain("displayHotZones");
    expect(mapSource).toContain("adminVenueAnchors");
    expect(pureSource).toContain("HOT_ZONE_RADIUS_METERS = 25");
  });
});

describe("Mapa: separación y selección de marcadores Brindis", () => {
  it("filtra marcadores inválidos y excluye al usuario actual", () => {
    const markers: FriendCheckinMarkerLike[] = [
      { id: 1, userId: "u1", name: "Ana", venueName: "Bar A", latitude: 10, longitude: -66, createdAt: "2026-01-01" },
      { id: 2, userId: "me", name: "Yo", venueName: "Bar B", latitude: 10.1, longitude: -66.1, createdAt: "2026-01-01" },
      { id: 3, userId: "u3", name: "Luis", venueName: "Bar C", latitude: Number.NaN, longitude: -66, createdAt: "2026-01-01" },
    ];
    const visible = filterFriendBrindisMarkers(markers, { excludeUserId: "me" });
    expect(visible).toHaveLength(1);
    expect(visible[0].userId).toBe("u1");
  });

  it("separa visualmente brindis apilados sin perder la coordenada real", () => {
    const stacked = [
      { id: 1, latitude: 10.0, longitude: -66.0 },
      { id: 2, latitude: 10.0, longitude: -66.0 },
      { id: 3, latitude: 10.0, longitude: -66.0 },
    ];
    const spread = spreadNearbyMarkers(stacked);
    expect(spread).toHaveLength(3);
    for (const m of spread) {
      expect(m.trueLatitude).toBe(10.0);
      expect(m.trueLongitude).toBe(-66.0);
      expect(m.spreadGroupSize).toBe(3);
    }
    const keys = new Set(spread.map((m) => `${m.latitude.toFixed(7)},${m.longitude.toFixed(7)}`));
    expect(keys.size).toBe(3);
  });

  it("no desfasa marcadores ya separados", () => {
    const apart = [
      { id: 1, latitude: 10.0, longitude: -66.0 },
      { id: 2, latitude: 10.01, longitude: -66.0 },
    ];
    const spread = spreadNearbyMarkers(apart);
    expect(spread[0].latitude).toBe(10.0);
    expect(spread[1].latitude).toBe(10.01);
    expect(spread.every((m) => m.spreadGroupSize === 1)).toBe(true);
  });

  it("el mapa usa spreadBrindisMarkers y toque único por onPress", () => {
    expect(mapSource).toContain("spreadBrindisMarkers");
    expect(mapSource).toContain("spreadNearbyMarkers");
    expect(mapSource).not.toContain("title={friend.name}");
    expect(mapSource).not.toContain("title={venue.name}");
    expect(mapSource).not.toContain("onSelect=");
    expect(mapSource).toContain("moveOnMarkerPress={false}");
    expect(mapSource).not.toContain("my-active-checkin");
  });
});

describe("legacy computeHotZoneCluster", () => {
  it("sigue formando cluster con count > 2 en 25 m", () => {
    const base = { latitude: 10.5, longitude: -66.9 };
    const p1 = { id: 1, latitude: base.latitude, longitude: base.longitude };
    const p2 = { id: 2, latitude: base.latitude + 0.00003, longitude: base.longitude };
    const p3 = { id: 3, latitude: base.latitude, longitude: base.longitude + 0.00003 };
    expect(computeHotZoneCluster([p1, p2])).toBeNull();
    expect(computeHotZoneCluster([p1, p2, p3])!.count).toBeGreaterThan(2);
  });
});
