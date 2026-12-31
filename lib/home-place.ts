import type { Drink } from "./drinks";
import { venueCategoriesFor } from "./drinks";
import { distanceInKm, type MapVenue } from "./map-venues";

export type Position = { latitude: number; longitude: number; accuracy: number | null };
export type VenueSuggestion = { venue: MapVenue; distanceKm: number };

/** El mismo radio que usa `find_pin_at_toast` al brindar. */
export const INSIDE_VENUE_METERS = 35;
export const NEARBY_VENUE_KM = 5;
/** Con peor precisión no se puede asegurar que la persona esté dentro. */
const MAX_INSIDE_ACCURACY_METERS = 60;

/** Local administrado en el que está la persona, o null si no se puede asegurar. */
export function venueAtPosition(venues: MapVenue[], position: Position | null): MapVenue | null {
  if (!position || (position.accuracy != null && position.accuracy > MAX_INSIDE_ACCURACY_METERS)) return null;
  const [closest] = byDistance(venues, position);
  return closest && closest.distanceKm * 1000 <= INSIDE_VENUE_METERS ? closest.venue : null;
}

/** Locales cercanos que sirven esa bebida: primero los que tienen promoción activa y luego por distancia. */
export function suggestVenues(venues: MapVenue[], position: Position | null, drink: Drink): VenueSuggestion[] {
  if (!position) return [];
  const categories = venueCategoriesFor(drink);
  return byDistance(venues.filter((venue) => venue.status !== "closed" && categories.includes(venue.category)), position)
    .filter((item) => item.distanceKm <= NEARBY_VENUE_KM)
    .sort((a, b) => Number(Boolean(b.venue.active_promotion)) - Number(Boolean(a.venue.active_promotion)))
    .slice(0, 6);
}

function byDistance(venues: MapVenue[], position: Position): VenueSuggestion[] {
  return venues
    .map((venue) => ({ venue, distanceKm: distanceInKm(position, venue) }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export type ToastingFriend = { userId: string; expiresAt: string | null; city: string | null };

/** Un amigo cuenta una sola vez y deja de contar en cuanto vence su brindis. */
export function activeToasts(rows: ToastingFriend[], now: number): ToastingFriend[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.userId) || (row.expiresAt != null && Date.parse(row.expiresAt) <= now)) return false;
    seen.add(row.userId);
    return true;
  });
}

/** La ciudad solo se nombra si todos los que brindan están en ella. */
export function sharedCity(rows: ToastingFriend[]): string | null {
  const city = rows[0]?.city ?? null;
  return city && rows.every((row) => row.city === city) ? city : null;
}
