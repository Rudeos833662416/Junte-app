import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DRINKS, findDrink, stepDrink, stepDrinkCategory, venueCategoriesFor } from "../lib/drinks";
import { activeToasts, sharedCity, suggestVenues, venueAtPosition } from "../lib/home-place";
import type { MapVenue } from "../lib/map-venues";

const venue = (id: number, category: MapVenue["category"], latitude: number, extra: Partial<MapVenue> = {}): MapVenue => ({
  id, name: `Local ${id}`, category, latitude, longitude: -69.3, address: null, city: "Barquisimeto", admin_photo_url: null, rating: null, opening_hours: null, status: "unknown", active_promotion: null, ...extra,
});
const at = (latitude: number, accuracy: number | null = 10) => ({ latitude, longitude: -69.3, accuracy });
const lager = findDrink("Lager")!;
const coffee = findDrink("Café")!;

describe("barra de lugar en Inicio", () => {
  it("detecta el local solo dentro de 35 m y con GPS preciso", () => {
    const venues = [venue(1, "cafe", 10)];
    expect(venueAtPosition(venues, at(10.0002))?.id).toBe(1); // ~22 m
    expect(venueAtPosition(venues, at(10.0004))).toBeNull(); // ~44 m
    expect(venueAtPosition(venues, at(10, 200))).toBeNull();
    expect(venueAtPosition(venues, null)).toBeNull();
  });

  it("recomienda según la bebida, sin locales lejanos ni cerrados", () => {
    const venues = [venue(1, "bar", 10.02), venue(2, "cafe", 10.01), venue(3, "bar", 10.01), venue(4, "bar", 11), venue(5, "bar", 10.001, { status: "closed" })];
    expect(suggestVenues(venues, at(10), lager).map((item) => item.venue.id)).toEqual([3, 1]);
    expect(suggestVenues(venues, at(10), coffee).map((item) => item.venue.id)).toEqual([2]);
    expect(suggestVenues(venues, null, lager)).toEqual([]);
  });

  it("pone primero los locales con promoción", () => {
    const venues = [venue(1, "bar", 10.001), venue(2, "bar", 10.02, { active_promotion: "2x1" })];
    expect(suggestVenues(venues, at(10), lager).map((item) => item.venue.id)).toEqual([2, 1]);
  });
});

describe("contador de amigos brindando", () => {
  it("no cuenta vencidos ni repite personas", () => {
    const row = (userId: string, expiresAt: string, city: string | null = "Barquisimeto") => ({ userId, expiresAt, city });
    const now = Date.parse("2026-12-31T20:00:00Z");
    const rows = activeToasts([row("a", "2026-12-31T20:10:00Z"), row("a", "2026-12-31T20:05:00Z"), row("b", "2026-12-31T19:59:00Z")], now);
    expect(rows.map((item) => item.userId)).toEqual(["a"]);
    expect(sharedCity(rows)).toBe("Barquisimeto");
    expect(sharedCity([...rows, row("c", "2026-12-31T20:10:00Z", null)])).toBeNull();
    expect(sharedCity([])).toBeNull();
  });
});

describe("bebidas", () => {
  it("recorre las 30 con las flechas y salta de tipo en vertical", () => {
    expect(DRINKS).toHaveLength(30);
    expect(stepDrink(findDrink("Trigo")!, 1).variant).toBe("Mojito");
    expect(stepDrink(lager, -1).variant).toBe("Café");
    expect(stepDrinkCategory(findDrink("Stout")!, 1).variant).toBe("Mojito");
    expect(venueCategoriesFor(coffee)).toEqual(["cafe"]);
  });

  it("cada bebida tiene su imagen llena y su vaso vacío", () => {
    const art = readFileSync("components/drink-art.ts", "utf8");
    for (const { variant } of DRINKS) expect(art).toMatch(new RegExp(`"?${variant}"?: \\{`));
    const files = [...art.matchAll(/@\/(assets\/drinks\/[\w-]+\.webp)/g)].map((match) => match[1]);
    expect(files.length).toBeGreaterThanOrEqual(40);
    for (const file of files) expect(existsSync(file), file).toBe(true);
  });
});
