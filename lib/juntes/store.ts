import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "@/lib/supabase";
import type { Junte, JunteMessage, JuntePerson, JuntePoll, JunteVote } from "./model";

/** Copia en el teléfono: la lista y los chats abren al instante y sin internet. */
const PREFIX = "junta2:juntes:v1:";
const CACHED_MESSAGES = 60;

export type JunteRoomCache = { messages: JunteMessage[]; polls: JuntePoll[]; votes: JunteVote[]; people: JuntePerson[] };

const memory = new Map<string, unknown>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function subscribeJuntes(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function read<T>(key: string, fallback: T): Promise<T> {
  if (memory.has(key)) return memory.get(key) as T;
  let value = fallback;
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    if (raw) value = JSON.parse(raw) as T;
  } catch {
    // Una copia dañada se ignora: el servidor la rehace.
  }
  if (!memory.has(key)) memory.set(key, value);
  return memory.get(key) as T;
}

async function write(key: string, value: unknown) {
  memory.set(key, value);
  notify();
  await AsyncStorage.setItem(PREFIX + key, JSON.stringify(value)).catch(() => undefined);
}

const listKey = (userId: string) => `${userId}:list`;
const roomKey = (userId: string, junteId: string) => `${userId}:room:${junteId}`;
const outboxKey = (userId: string) => `${userId}:outbox`;
const NO_JUNTES: Junte[] = [];
const NO_MESSAGES: JunteMessage[] = [];

export const peekJuntes = (userId: string | undefined) => (userId ? (memory.get(listKey(userId)) as Junte[] | undefined) : undefined) ?? NO_JUNTES;
export const loadJuntes = (userId: string) => read<Junte[]>(listKey(userId), []);
export const saveJuntes = (userId: string, juntes: Junte[]) => write(listKey(userId), juntes);
export const patchJunte = async (userId: string, junteId: string, patch: Partial<Junte>) =>
  saveJuntes(userId, (await loadJuntes(userId)).map((junte) => (junte.id === junteId ? { ...junte, ...patch } : junte)));

export const loadRoom = (userId: string, junteId: string) => read<JunteRoomCache | null>(roomKey(userId, junteId), null);
export const saveRoom = (userId: string, junteId: string, room: JunteRoomCache) =>
  write(roomKey(userId, junteId), { ...room, messages: room.messages.slice(0, CACHED_MESSAGES) });

export async function forgetJunte(userId: string, junteId: string) {
  await saveJuntes(userId, (await loadJuntes(userId)).filter((junte) => junte.id !== junteId));
  await saveOutbox(userId, (await loadOutbox(userId)).filter((message) => message.junte_id !== junteId));
  memory.delete(roomKey(userId, junteId));
  await AsyncStorage.removeItem(PREFIX + roomKey(userId, junteId)).catch(() => undefined);
}

// ---- cola de envíos: sobrevive a cerrar la app
export const peekOutbox = (userId: string | undefined) => (userId ? (memory.get(outboxKey(userId)) as JunteMessage[] | undefined) : undefined) ?? NO_MESSAGES;
const loadOutbox = (userId: string) => read<JunteMessage[]>(outboxKey(userId), []);
const saveOutbox = (userId: string, messages: JunteMessage[]) => write(outboxKey(userId), messages);
const flushing = new Map<string, Promise<void>>();

type Sender = (message: JunteMessage) => Promise<JunteMessage>;

/** Envía en orden. Sin red, lo pendiente espera; si el servidor lo rechaza, queda marcado para que la persona decida. */
export function flushOutbox(userId: string, send: Sender): Promise<void> {
  const running = flushing.get(userId);
  if (running) return running;
  const run = (async () => {
    await loadOutbox(userId);
    for (;;) {
      const next = peekOutbox(userId).find((message) => message.local?.state === "sending");
      if (!next) return;
      let confirmed: JunteMessage;
      try {
        confirmed = await send(next);
      } catch (error) {
        if (isConnectionProblem(error)) return;
        await patchPending(userId, next.id, "failed");
        continue;
      }
      await discardPending(userId, next.id, confirmed);
    }
  })().finally(() => flushing.delete(userId));
  flushing.set(userId, run);
  return run;
}

function isConnectionProblem(error: unknown) {
  const { name = "", message = "", status = 0 } = (error ?? {}) as { name?: string; message?: string; status?: number };
  return status === 408 || status >= 500 || /network|fetch|timeout|offline|conex|sesión expiró/i.test(`${name} ${message}`);
}

async function patchPending(userId: string, id: string, state: "sending" | "failed") {
  await saveOutbox(userId, (await loadOutbox(userId)).map((message) => (message.id === id && message.local ? { ...message, local: { ...message.local, state } } : message)));
}

/** Al confirmarse pasa a la copia del chat, para que no desaparezca antes de llegar el aviso en vivo. */
async function discardPending(userId: string, id: string, confirmed?: JunteMessage) {
  if (confirmed) for (const listener of confirmedListeners) listener(confirmed);
  await saveOutbox(userId, (await loadOutbox(userId)).filter((message) => message.id !== id));
}

const confirmedListeners = new Set<(message: JunteMessage) => void>();
export function onMessageConfirmed(listener: (message: JunteMessage) => void) {
  confirmedListeners.add(listener);
  return () => {
    confirmedListeners.delete(listener);
  };
}

export async function enqueueMessage(userId: string, message: JunteMessage, send: Sender) {
  await saveOutbox(userId, [...(await loadOutbox(userId)), message]);
  await flushOutbox(userId, send);
  // Si otra vuelta terminaba justo al encolar, este mensaje aún podría quedar pendiente.
  if (peekOutbox(userId).some((item) => item.id === message.id && item.local?.state === "sending")) await flushOutbox(userId, send);
}

export async function retryPending(userId: string, id: string, send: Sender) {
  await patchPending(userId, id, "sending");
  await flushOutbox(userId, send);
}

export const cancelPending = (userId: string, id: string) => discardPending(userId, id);

// ---- invitación abierta sin haber iniciado sesión
const PENDING_INVITE = "junta2:pending-junte-invite";
export const savePendingInvite = (code: string) => AsyncStorage.setItem(PENDING_INVITE, code).catch(() => undefined);
export async function takePendingInvite() {
  const code = await AsyncStorage.getItem(PENDING_INVITE).catch(() => null);
  if (code) await AsyncStorage.removeItem(PENDING_INVITE).catch(() => undefined);
  return code;
}

export async function clearJuntesCache() {
  memory.clear();
  notify();
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
  await AsyncStorage.multiRemove(keys.filter((key) => key.startsWith(PREFIX))).catch(() => undefined);
}

supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") void clearJuntesCache();
});
