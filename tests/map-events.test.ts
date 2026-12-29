import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { eventPlace, eventWhen, filterMapEvents, type MapEvent } from "../lib/map-events";
import type { MapVenue } from "../lib/map-venues";

const venue: MapVenue = { id: 1, name: "Club Tamaca", category: "club", latitude: 10, longitude: -69, address: null, city: null, admin_photo_url: null, rating: null, opening_hours: null, status: "open", active_promotion: null };
const at = (day: number, hour: number) => new Date(2027, 0, day, hour).toISOString();
const event = (start: string, end: string): MapEvent => ({ id: "e", title: "Concierto", imageUrl: null, startsAt: start, endsAt: end, venue });
const now = new Date(2027, 0, 4, 12);

describe("eventos del mapa", () => {
  it("describe cuándo es", () => {
    expect(eventWhen(event(at(4, 20), at(4, 23)), now)).toBe("Hoy: 8:00 p. m. · Abierto");
    expect(eventWhen(event(at(4, 10), at(4, 14)), now)).toBe("Ahora · hasta 2:00 p. m.");
    expect(eventWhen(event(at(5, 20), at(5, 23)), now)).toBe("Mañana: 8:00 p. m.");
    expect(eventWhen(event(at(9, 20), at(9, 23)), now)).toMatch(/9 ene.*: 8:00 p\. m\.$/);
  });
  it("muestra distancia solo si hay ubicación", () => {
    expect(eventPlace(venue, null)).toBe("Club Tamaca");
    expect(eventPlace(venue, { latitude: 10, longitude: -69 })).toBe("0 m · Club Tamaca");
  });
  it("oculta los terminados y respeta los filtros", () => {
    const live = event(at(4, 20), at(4, 23));
    expect(filterMapEvents([event(at(4, 8), at(4, 11)), live], "all", now)).toEqual([live]);
    expect(filterMapEvents([live], "event", now)).toHaveLength(1);
    expect(filterMapEvents([live], "club", now)).toHaveLength(1);
    expect(filterMapEvents([live], "cafe", now)).toHaveLength(0);
  });
  it("solo los administradores crean, y siempre en un local administrado", () => {
    const sql = readFileSync("supabase/migrations/0081_map_events.sql", "utf8");
    expect(sql.match(/public\.is_admin\(\)/g)?.length).toBeGreaterThanOrEqual(4);
    expect(sql).toContain("is distinct from 'device'");
    expect(sql).not.toMatch(/insert into public\.venues/);
    expect(readFileSync("components/social-map-screen.tsx", "utf8")).toMatch(/isAdmin \? <Pressable[^>]*accessibilityLabel="Crear evento"/);
  });
  it("Inicio pide solo Estados propios y de amigos", () => {
    expect(readFileSync("app/(tabs)/stories.tsx", "utf8")).toContain('.in("user_id", audienceIds)');
    expect(readFileSync("app/(tabs)/index.tsx", "utf8")).not.toContain('.from("stories")');
  });
});
