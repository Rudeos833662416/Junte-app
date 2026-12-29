import type { SupabaseClient } from "@supabase/supabase-js";
import { VENUE_ASSETS_BUCKET } from "@/lib/events-admin";
import type { MapEvent } from "@/lib/map-events";
import { normalizeMapVenue, type MapVenue } from "@/lib/map-venues";
import { compressImageForUpload, uploadUriToStorage } from "@/lib/media-upload";
import { supabase } from "@/lib/supabase";

// La tabla no está en database.types.ts; su forma vive en lib/map-events.ts.
const db = supabase as unknown as SupabaseClient;
const VENUE_COLUMNS = "id, name, category, latitude, longitude, address, city, admin_photo_url, rating, opening_hours, venue_status, active_promotion";
const EVENT_COLUMNS = `id, title, image_url, starts_at, ends_at, venue:venues(${VENUE_COLUMNS})`;

type EventRow = { id: string; title: string; image_url: string | null; starts_at: string; ends_at: string; venue: Parameters<typeof normalizeMapVenue>[0] | null };

function toEvent(row: EventRow): MapEvent | null {
  const venue = row.venue ? normalizeMapVenue(row.venue) : null;
  return venue ? { id: row.id, title: row.title, imageUrl: row.image_url, startsAt: row.starts_at, endsAt: row.ends_at, venue } : null;
}

export async function fetchMapEvents() {
  const { data, error } = await db.from("map_events").select(EVENT_COLUMNS).gt("ends_at", new Date().toISOString()).order("starts_at").limit(20);
  if (error) throw error;
  return ((data ?? []) as unknown as EventRow[]).map(toEvent).filter((event): event is MapEvent => event !== null);
}

export async function fetchMapEvent(id: string) {
  const { data, error } = await db.from("map_events").select(EVENT_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toEvent(data as unknown as EventRow) : null;
}

export async function fetchEventVenues() {
  const { data, error } = await supabase.from("venues").select(VENUE_COLUMNS).neq("source", "device").order("name").limit(300);
  if (error) throw error;
  return (data ?? []).map((row) => normalizeMapVenue(row as Parameters<typeof normalizeMapVenue>[0])).filter((venue): venue is MapVenue => venue !== null);
}

/** Limpieza sin bloquear: una foto huérfana no debe impedir guardar ni borrar. */
function removeImage(url: string | null | undefined) {
  const path = url?.split(`/${VENUE_ASSETS_BUCKET}/`)[1];
  if (path?.startsWith("events/")) void supabase.storage.from(VENUE_ASSETS_BUCKET).remove([decodeURIComponent(path)]).catch(() => undefined);
}

export type MapEventDraft = { id: string; title: string; venueId: number; startsAt: Date; endsAt: Date; imageUri: string | null };

/** El id nace en el teléfono: repetir tras un corte de red no duplica el evento. */
export async function saveMapEvent(draft: MapEventDraft, previous: MapEvent | null) {
  let imageUrl = draft.imageUri;
  if (imageUrl && imageUrl !== previous?.imageUrl) {
    const image = await compressImageForUpload(imageUrl, "feed");
    const path = `events/${draft.id}/${Date.now()}.jpg`;
    await uploadUriToStorage(VENUE_ASSETS_BUCKET, path, image.uri, image.mimeType);
    imageUrl = supabase.storage.from(VENUE_ASSETS_BUCKET).getPublicUrl(path).data.publicUrl;
  }
  const values = { title: draft.title.trim(), venue_id: draft.venueId, starts_at: draft.startsAt.toISOString(), ends_at: draft.endsAt.toISOString(), image_url: imageUrl };
  const { error } = await db.from("map_events").upsert({ id: draft.id, ...values });
  if (error) throw error;
  if (previous && previous.imageUrl !== imageUrl) removeImage(previous.imageUrl);
}

export async function deleteMapEvent(event: MapEvent) {
  const { error } = await db.from("map_events").delete().eq("id", event.id);
  if (error) throw error;
  removeImage(event.imageUrl);
}
