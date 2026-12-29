import { formatClock, startOfDay } from "./juntes/model";
import { distanceInKm, formatVenueDistance, type MapVenue, type VenueCategory } from "./map-venues";

export type MapEvent = {
  id: string;
  title: string;
  imageUrl: string | null;
  startsAt: string;
  endsAt: string;
  venue: MapVenue;
};

/** «Eventos» muestra todos; el resto de filtros mira la categoría del local. */
export function filterMapEvents(events: MapEvent[], category: VenueCategory, now = new Date()) {
  return events.filter((event) => Date.parse(event.endsAt) > now.getTime() && (category === "all" || category === "event" || event.venue.category === category));
}

export function eventWhen(event: Pick<MapEvent, "startsAt" | "endsAt"> & { venue?: Pick<MapVenue, "status"> }, now = new Date()) {
  const start = new Date(event.startsAt);
  if (start <= now) return `Ahora · hasta ${formatClock(new Date(event.endsAt))}`;
  const days = Math.round((startOfDay(start).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (days === 0) return `Hoy: ${formatClock(start)}${event.venue?.status === "open" ? " · Abierto" : ""}`;
  const day = days === 1 ? "Mañana" : start.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" });
  return `${day}: ${formatClock(start)}`;
}

export function eventPlace(venue: MapVenue, from: { latitude: number; longitude: number } | null) {
  return from ? `${formatVenueDistance(distanceInKm(from, venue))} · ${venue.name}` : venue.name;
}
