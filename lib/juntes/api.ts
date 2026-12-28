import type { SupabaseClient } from "@supabase/supabase-js";
import * as FileSystem from "expo-file-system/legacy";
import { chatMediaLocalUri, compressImageForUpload, uploadUriToStorage } from "@/lib/media-upload";
import { mapSupabaseErrorToUserMessage } from "@/lib/network-state";
import { supabase, SUPABASE_URL } from "@/lib/supabase";
import { deviceTimeZone, type Junte, type JunteForm, type JunteMessage, type JuntePerson, type JuntePoll, type JunteVote } from "./model";

// Las tablas de Juntes no están en database.types.ts; los tipos viven en model.ts.
const db = supabase as unknown as SupabaseClient;
export const JUNTE_PAGE = 40;
const MESSAGE_COLUMNS = "id, junte_id, sender_id, kind, body, poll_id, media_path, media_width, media_height, created_at, deleted_at";

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data as T;
}

/** Los avisos escritos en la migración (P0001) ya están en español; el resto se traduce. */
export function junteErrorMessage(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  if ((code === "P0001" || code === "42501") && message && /[.»]$/.test(message)) return message;
  return mapSupabaseErrorToUserMessage(error).message;
}

export const inviteLink = (code: string) => `${SUPABASE_URL}/functions/v1/junte-invite/${code}`;

/** Sin sesión renovada PostgREST contesta como anónimo: se trata como falta de red, no como rechazo. */
async function requireSession() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("network request failed");
}

export async function fetchJuntes() {
  await requireSession();
  return rpc<Junte[]>("get_my_juntes");
}
export const fetchJuntesBadge = () => rpc<number>("get_juntes_badge");
export const fetchPeople = (junteId: string) => rpc<JuntePerson[]>("get_junte_people", { p_junte_id: junteId });

export async function fetchMessages(junteId: string, before?: string) {
  let query = db.from("junte_messages").select(MESSAGE_COLUMNS).eq("junte_id", junteId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(JUNTE_PAGE);
  // lte y no lt: dos mensajes pueden compartir hora; mergeMessages quita el repetido.
  if (before) query = query.lte("created_at", before);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as JunteMessage[];
}

export async function fetchAlbum(junteId: string) {
  const { data, error } = await db.from("junte_messages").select(MESSAGE_COLUMNS).eq("junte_id", junteId).eq("kind", "photo").is("deleted_at", null).order("created_at", { ascending: false }).limit(500);
  if (error) throw error;
  return (data ?? []) as JunteMessage[];
}

export async function fetchPolls(junteId: string) {
  const [polls, votes] = await Promise.all([
    db.from("junte_polls").select("id, kind, question, options:junte_poll_options(id, position, label, rsvp)").eq("junte_id", junteId),
    db.from("junte_poll_votes").select("poll_id, user_id, option_id").eq("junte_id", junteId),
  ]);
  if (polls.error) throw polls.error;
  if (votes.error) throw votes.error;
  return { polls: (polls.data ?? []) as JuntePoll[], votes: (votes.data ?? []) as JunteVote[] };
}

/** Repetible: el id lo pone el teléfono, así que un reintento nunca duplica el mensaje. Devuelve el mensaje ya confirmado. */
export async function sendMessage({ local, ...message }: JunteMessage): Promise<JunteMessage> {
  await requireSession();
  let mediaPath: string | null = null;
  if (message.kind === "photo") {
    const compressed = await compressImageForUpload(local?.uri ?? "", "feed");
    mediaPath = `${message.sender_id}/${message.junte_id}/${message.id}.jpg`;
    await uploadUriToStorage("junte-media", mediaPath, compressed.uri, compressed.mimeType);
    // Deja la foto en la caché del chat para no volver a descargarla.
    const cached = chatMediaLocalUri("junte-media", mediaPath);
    if (cached) await FileSystem.copyAsync({ from: compressed.uri, to: cached }).catch(() => undefined);
  }
  const { error } = await db.from("junte_messages").insert({
    id: message.id, junte_id: message.junte_id, sender_id: message.sender_id, kind: message.kind, body: message.body,
    media_path: mediaPath, media_width: message.media_width, media_height: message.media_height,
  });
  if (error && error.code !== "23505") throw error;
  return { ...message, media_path: mediaPath, created_at: new Date().toISOString() };
}

export async function deleteMessage(messageId: string) {
  const path = await rpc<string | null>("delete_junte_message", { p_message_id: messageId });
  if (path) await supabase.storage.from("junte-media").remove([path]);
}

const formArgs = (form: JunteForm) => ({
  p_name: form.name.trim(), p_category: form.category, p_starts_at: form.startsAt.toISOString(), p_time_zone: deviceTimeZone(),
  p_place: form.place.trim() || null, p_venue_id: form.venueId, p_reminders: form.reminders,
});
export const createJunte = (id: string, form: JunteForm, externalInvite: boolean, friendIds: string[]) =>
  rpc<string>("create_junte", { p_id: id, ...formArgs(form), p_external_invite: externalInvite, p_friend_ids: friendIds });
export const updateJunte = (id: string, form: JunteForm) => rpc<void>("update_junte", { p_junte_id: id, ...formArgs(form) });
export const cancelJunte = (id: string) => rpc<void>("cancel_junte", { p_junte_id: id });
export const leaveJunte = (id: string) => rpc<void>("leave_junte", { p_junte_id: id });
export const respondInvite = (id: string, accept: boolean) => rpc<void>("respond_junte_invite", { p_junte_id: id, p_accept: accept });
export const inviteFriends = (id: string, friendIds: string[]) => rpc<number>("invite_to_junte", { p_junte_id: id, p_friend_ids: friendIds });
export const removeMember = (id: string, userId: string) => rpc<void>("remove_junte_member", { p_junte_id: id, p_user_id: userId });
export const setInviteLink = (id: string, enabled: boolean) => rpc<string | null>("set_junte_invite_link", { p_junte_id: id, p_enabled: enabled });
export const markRead = (id: string) => rpc<void>("mark_junte_read", { p_junte_id: id });
export const createPoll = (id: string, junteId: string, question: string, options: string[]) =>
  rpc<string>("create_junte_poll", { p_id: id, p_junte_id: junteId, p_question: question, p_options: options });
export const votePoll = (pollId: string, optionId: string) => rpc<void>("vote_junte_poll", { p_poll_id: pollId, p_option_id: optionId });
export const joinByCode = (code: string) => rpc<string>("join_junte_by_code", { p_code: code });

export type InvitePreview = Pick<Junte, "name" | "category" | "starts_at" | "place" | "member_count"> & { junte_id: string; joined: boolean };
export const previewInvite = (code: string) => rpc<InvitePreview | null>("preview_junte_invite", { p_code: code });

export async function setMuted(junteId: string, userId: string, muted: boolean) {
  const { error } = await db.from("junte_members").update({ muted }).eq("junte_id", junteId).eq("user_id", userId);
  if (error) throw error;
}

export async function fetchFriends() {
  const friends = await rpc<{ id: string; name: string | null; username: string | null }[]>("get_my_accepted_friends");
  return friends.map((friend) => ({
    id: friend.id,
    name: friend.name?.trim() || friend.username?.trim() || "Amigo",
  }));
}

/** Solo locales administrados: un junte nunca crea pines nuevos. */
export async function searchVenues(query: string) {
  const term = query.replace(/[%_,()\\]/g, " ").trim();
  if (term.length < 2) return [];
  const { data } = await supabase.from("venues").select("id, name, address").neq("source", "device").ilike("name", `%${term}%`).limit(5);
  return (data ?? []) as { id: number; name: string; address: string | null }[];
}
