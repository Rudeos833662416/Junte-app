import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  computeHotZoneCluster,
  filterFriendBrindisMarkers,
  haversineMeters,
  HOT_ZONE_MIN_COUNT,
  HOT_ZONE_RADIUS_METERS,
  type FriendCheckinMarkerLike,
} from "../lib/map-hotspots";

const mapSource = readFileSync(resolve(process.cwd(), "components/social-map-screen.tsx"), "utf8");
const helperSource = readFileSync(resolve(process.cwd(), "lib/friend-checkins.ts"), "utf8");
const pureSource = readFileSync(resolve(process.cwd(), "lib/map-hotspots.ts"), "utf8");

describe("Mapa: Haversine y zona caliente 25 m", () => {
  it("mide distancia real en metros con Haversine", () => {
    const a = { latitude: 10.0, longitude: -66.0 };
    const b = { latitude: 10.0001, longitude: -66.0 };
    const meters = haversineMeters(a, b);
    expect(meters).toBeGreaterThan(10);
    expect(meters).toBeLessThan(13);
  });

  it("forma zona caliente solo con más de 2 personas (count > 2) en 25 m", () => {
    expect(HOT_ZONE_RADIUS_METERS).toBe(25);
    expect(HOT_ZONE_MIN_COUNT).toBe(3);
    const base = { latitude: 10.5, longitude: -66.9 };
    const p1 = { id: 1, latitude: base.latitude, longitude: base.longitude };
    const p2 = { id: 2, latitude: base.latitude + 0.00003, longitude: base.longitude };
    const p3 = { id: 3, latitude: base.latitude, longitude: base.longitude + 0.00003 };
    expect(computeHotZoneCluster([p1, p2])).toBeNull();
    const cluster = computeHotZoneCluster([p1, p2, p3]);
    expect(cluster).not.toBeNull();
    expect(cluster!.count).toBeGreaterThan(2);
  });

  it("pinta zona con umbral displayHotZoneCount > 2", () => {
    expect(mapSource).toContain("<Circle");
    expect(mapSource).toContain("displayHotZoneCount > 2");
    expect(mapSource).toContain("{displayHotZoneCount} Brindis");
    expect(mapSource).toContain('fillColor="rgba(239, 68, 68, 0.18)"');
    expect(helperSource).toContain("computeHotZoneCluster");
    expect(pureSource).toContain("HOT_ZONE_RADIUS_METERS = 25");
    expect(pureSource).toContain("haversineMeters");
  });
});

describe("Mapa: marcadores de Brindis", () => {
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
});
