import { normalizeText } from "../text-search";

export const JUNTE_CATEGORIES = [
  { id: "birthday", emoji: "🎂", label: "Cumpleaños" },
  { id: "coffee", emoji: "☕", label: "Café" },
  { id: "drinks", emoji: "🍻", label: "Tragos" },
  { id: "food", emoji: "🍔", label: "Comida" },
  { id: "sports", emoji: "⚽", label: "Deporte" },
  { id: "party", emoji: "🎉", label: "Fiesta" },
  { id: "trip", emoji: "🏖️", label: "Paseo" },
  { id: "other", emoji: "📌", label: "Otro" },
] as const;

export type JunteCategory = (typeof JUNTE_CATEGORIES)[number]["id"];

export type Junte = {
  id: string;
  name: string;
  category: JunteCategory;
  starts_at: string;
  time_zone: string;
  place: string | null;
  venue_id: number | null;
  status: "active" | "cancelled";
  reminders_enabled: boolean;
  role: "admin" | "member";
  my_status: "invited" | "joined";
  muted: boolean;
  invited_by_name: string;
  member_count: number;
  invite_code: string | null;
  last_kind: JunteMessageKind | null;
  last_body: string | null;
  last_deleted: boolean;
  last_sender_name: string | null;
  last_at: string;
  unread: number;
};

export type JunteMessageKind = "text" | "photo" | "poll" | "system";

export type JunteMessage = {
  id: string;
  junte_id: string;
  sender_id: string | null;
  kind: JunteMessageKind;
  body: string;
  poll_id: string | null;
  media_path: string | null;
  media_width: number | null;
  media_height: number | null;
  created_at: string;
  deleted_at: string | null;
  /** Solo en mensajes que aún no confirmó el servidor. */
  local?: { uri: string | null; state: "sending" | "failed" };
};

export type JuntePoll = {
  id: string;
  kind: "attendance" | "custom";
  question: string;
  options: { id: string; position: number; label: string; rsvp: "going" | "maybe" | "declined" | null }[];
};
export type JunteVote = { poll_id: string; user_id: string; option_id: string };
export type JuntePerson = { id: string; name: string; avatar_url: string | null; role: "admin" | "member" | null; status: "joined" | "invited" | "left" };
export type JunteForm = {
  name: string;
  category: JunteCategory;
  startsAt: Date;
  place: string;
  venueId: number | null;
  reminders: boolean;
};

export function junteCategory(id: string) {
  return JUNTE_CATEGORIES.find((item) => item.id === id) ?? JUNTE_CATEGORIES[JUNTE_CATEGORIES.length - 1];
}

/** Fecha en la hora del lugar, para que coincida con la del recordatorio en todos los teléfonos. */
export function formatJunteDate(startsAt: string, timeZone?: string) {
  const options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  const date = new Date(startsAt);
  try {
    return date.toLocaleString("es", { ...options, timeZone });
  } catch {
    return date.toLocaleString("es", options);
  }
}

export function formatActivityTime(value: string, now = new Date()) {
  const date = new Date(value);
  const days = Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / 86_400_000);
  if (days <= 0) return date.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "Ayer";
  return date.toLocaleDateString("es", { day: "numeric", month: "short" });
}

export function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function juntePreview(junte: Pick<Junte, "my_status" | "invited_by_name" | "last_kind" | "last_body" | "last_deleted" | "last_sender_name">) {
  if (junte.my_status === "invited") return `${junte.invited_by_name} te invitó`;
  if (!junte.last_kind) return "";
  const body = junte.last_deleted
    ? "Mensaje eliminado"
    : junte.last_kind === "photo"
      ? `📷 ${junte.last_body || "Foto"}`
      : junte.last_kind === "poll"
        ? `📊 ${junte.last_body}`
        : junte.last_body ?? "";
  return junte.last_sender_name ? `${junte.last_sender_name}: ${body}` : body;
}

export function filterJuntes(juntes: readonly Junte[], query: string) {
  const needle = normalizeText(query);
  return needle ? juntes.filter((junte) => normalizeText(`${junte.name} ${junte.place ?? ""}`).includes(needle)) : [...juntes];
}

export function isJunteActive(junte: Pick<Junte, "status" | "my_status">) {
  return junte.status === "active" && junte.my_status === "joined";
}

/** Une páginas y avisos en vivo sin duplicados, del más nuevo al más antiguo (la lista va invertida). */
export function mergeMessages(current: readonly JunteMessage[], incoming: readonly JunteMessage[]) {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    // Un INSERT retrasado no resucita un mensaje ya eliminado.
    if (byId.get(message.id)?.deleted_at && !message.deleted_at) continue;
    byId.set(message.id, message);
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : -1));
}

/** Lo pendiente va siempre al final del chat y desaparece en cuanto el servidor lo confirma. */
export function withPending(messages: readonly JunteMessage[], pending: readonly JunteMessage[]) {
  const confirmed = new Set(messages.map((message) => message.id));
  return [...pending.filter((message) => !confirmed.has(message.id)).reverse(), ...messages];
}

export function upsertVote(votes: readonly JunteVote[], vote: JunteVote) {
  return [...votes.filter((item) => item.poll_id !== vote.poll_id || item.user_id !== vote.user_id), vote];
}

export function tallyPoll(poll: JuntePoll, votes: readonly JunteVote[], userId: string) {
  const mine = votes.filter((vote) => vote.poll_id === poll.id);
  const total = mine.length;
  return {
    total,
    options: [...poll.options]
      .sort((a, b) => a.position - b.position)
      .map((option) => {
        const voters = mine.filter((vote) => vote.option_id === option.id).map((vote) => vote.user_id);
        return { ...option, voters, count: voters.length, percent: total ? Math.round((voters.length / total) * 100) : 0, selected: voters.includes(userId) };
      }),
  };
}

export function normalizeInviteCode(value: string) {
  const tail = value.trim().split("?")[0].split("/").filter(Boolean).pop() ?? "";
  const code = tail.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-HJ-NP-Z2-9]{10}$/.test(code) ? code : null;
}

export function inviteText(junte: Pick<Junte, "name" | "category" | "starts_at" | "time_zone" | "place">, link: string, code: string) {
  return [
    `${junteCategory(junte.category).emoji} Te invito a «${junte.name}»`,
    `📅 ${formatJunteDate(junte.starts_at, junte.time_zone)}`,
    ...(junte.place ? [`📍 ${junte.place}`] : []),
    "",
    `Únete en Junta2: ${link}`,
    `Código: ${code}`,
  ].join("\n");
}

/** Semanas del mes empezando en lunes; null son huecos. */
export function monthGrid(year: number, month: number) {
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(offset).fill(null), ...Array.from({ length: days }, (_, index) => index + 1)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** Atajos de fecha: hoy, mañana y el próximo sábado (si no es ya uno de los dos). */
export function quickDates(now = new Date()) {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const toSaturday = (6 - now.getDay() + 7) % 7;
  return [
    { label: "Hoy", date: day(0) },
    { label: "Mañana", date: day(1) },
    ...(toSaturday > 1 ? [{ label: "Sábado", date: day(toSaturday) }] : []),
  ];
}

export function withDay(value: Date, day: Date) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), value.getHours(), value.getMinutes());
}

/** `patch.hour` va de 1 a 12, como en el reloj de la pantalla. */
export function withTime(value: Date, patch: { hour?: number; minute?: number; pm?: boolean }) {
  const pm = patch.pm ?? value.getHours() >= 12;
  const hour = (patch.hour ?? value.getHours()) % 12;
  return new Date(value.getFullYear(), value.getMonth(), value.getDate(), hour + (pm ? 12 : 0), patch.minute ?? value.getMinutes());
}

export function formatClock(value: Date) {
  const hours = value.getHours();
  return `${hours % 12 || 12}:${String(value.getMinutes()).padStart(2, "0")} ${hours < 12 ? "a. m." : "p. m."}`;
}

export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
