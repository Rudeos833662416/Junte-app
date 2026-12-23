import AsyncStorage from "@react-native-async-storage/async-storage";
import { advanceStatus, messageStatus, type MessageStatus } from "./message-status";

export type ChatMessageKind = "text" | "story_reaction" | "story_reply" | "story_quick_reaction";

export type CachedChatMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  updated_at?: string | null;
  delivered_at?: string | null;
  client_message_id?: string | null;
  pending?: boolean;
  mutationStatus?: "failed";
  story_id?: number | null;
  kind?: ChatMessageKind | string;
  audio_path?: string | null;
  duration_ms?: number | null;
  audio_url?: string | null;
  media_path?: string | null;
  media_type?: string | null;
  media_url?: string | null;
  media_width?: number | null;
  media_height?: number | null;
  reply_to_message_id?: string | null;
  reply_to_body?: string | null;
  reply_to_sender_id?: string | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  reactions?: Record<string, string>;
};

export type InboxLastStatus = MessageStatus;

export type CachedConversation = {
  otherId: string;
  name: string;
  avatarUrl: string | null;
  lastBody: string;
  lastAt: string;
  unread: number;
  lastMessageId?: string | null;
  lastFromMe?: boolean;
  lastStatus?: InboxLastStatus | null;
};

/** Texto de una línea para bandeja y citas: una foto sin comentario no debe verse vacía. */
export function messagePreviewText(message: { body?: string | null; kind?: string | null; deleted_at?: string | null }) {
  if (message.deleted_at) return "Mensaje eliminado";
  const body = message.body?.trim() ?? "";
  if (message.kind === "image") return body ? `📷 ${body}` : "📷 Foto";
  if (message.kind === "video") return body ? `🎥 ${body}` : "🎥 Vídeo";
  if (message.kind === "voice_note") return "🎤 Nota de voz";
  if (message.kind === "location") return `📍 ${body || "Ubicación"}`;
  return body;
}

type LegacyPersistedChatStore = {
  inbox?: CachedConversation[];
  conversations?: Record<string, CachedChatMessage[]>;
  drafts?: Record<string, string>;
};

const LEGACY_PREFIX = "junta2:chat-store:v1:";
const INBOX_PREFIX = "junta2:chat-inbox:v2:";
const DRAFTS_PREFIX = "junta2:chat-drafts:v2:";
const CONV_PREFIX = "junta2:chat:v2:";
export const MAX_CACHED_MESSAGES = 80;
const MAX_INBOX = 300;
const PENDING_MESSAGE_TTL_MS = 30_000;
const PERSIST_DEBOUNCE_MS = 600;

let activeScope: string | null = null;
let hydrationGeneration = 0;
let hydratePromise: Promise<void> | null = null;
let hydratedScope: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let inboxCache: CachedConversation[] = [];
const conversationCache = new Map<string, CachedChatMessage[]>();
const draftsByPeerId = new Map<string, string>();
const dirtyPeers = new Set<string>();
let inboxDirty = false;
let draftsDirty = false;
const hydratedPeers = new Set<string>();
const inboxListeners = new Set<(items: CachedConversation[]) => void>();

function inboxKey(scope: string) {
  return `${INBOX_PREFIX}${scope}`;
}
function draftsKey(scope: string) {
  return `${DRAFTS_PREFIX}${scope}`;
}
function conversationKey(scope: string, peerId: string) {
  return `${CONV_PREFIX}${scope}:${peerId}`;
}

function notifyInboxListeners() {
  const snapshot = inboxCache;
  for (const listener of inboxListeners) {
    try {
      listener(snapshot);
    } catch {
      /* ignore */
    }
  }
}

export function expireStalePendingMessages(messages: CachedChatMessage[], now = Date.now()) {
  return messages.map((message) => {
    if (!message.pending || message.mutationStatus === "failed") return message;
    const created = new Date(message.created_at).getTime();
    if (!Number.isFinite(created) || now - created < PENDING_MESSAGE_TTL_MS) return message;
    return { ...message, pending: false, mutationStatus: "failed" as const };
  });
}

async function migrateLegacyIfNeeded(scope: string) {
  const legacyRaw = await AsyncStorage.getItem(`${LEGACY_PREFIX}${scope}`);
  if (!legacyRaw) return;
  try {
    const parsed = JSON.parse(legacyRaw) as LegacyPersistedChatStore;
    const inbox = Array.isArray(parsed.inbox) ? parsed.inbox.slice(0, MAX_INBOX) : [];
    const drafts =
      parsed.drafts && typeof parsed.drafts === "object" && !Array.isArray(parsed.drafts) ? parsed.drafts : {};
    const conversations =
      parsed.conversations && typeof parsed.conversations === "object" && !Array.isArray(parsed.conversations)
        ? parsed.conversations
        : {};
    await AsyncStorage.setItem(inboxKey(scope), JSON.stringify(inbox));
    await AsyncStorage.setItem(draftsKey(scope), JSON.stringify(drafts));
    await Promise.all(
      Object.entries(conversations).map(([peerId, messages]) => {
        if (!Array.isArray(messages)) return Promise.resolve();
        return AsyncStorage.setItem(
          conversationKey(scope, peerId),
          JSON.stringify(expireStalePendingMessages(messages).slice(0, MAX_CACHED_MESSAGES)),
        );
      }),
    );
    await AsyncStorage.removeItem(`${LEGACY_PREFIX}${scope}`);
  } catch {
    /* blob legado inválido */
  }
}

async function writePersistNow() {
  if (!activeScope) return;
  const scope = activeScope;
  const ops: Promise<unknown>[] = [];
  if (inboxDirty) {
    ops.push(AsyncStorage.setItem(inboxKey(scope), JSON.stringify(inboxCache.slice(0, MAX_INBOX))));
    inboxDirty = false;
  }
  if (draftsDirty) {
    const drafts: Record<string, string> = {};
    for (const [peerId, draft] of draftsByPeerId) drafts[peerId] = draft;
    ops.push(AsyncStorage.setItem(draftsKey(scope), JSON.stringify(drafts)));
    draftsDirty = false;
  }
  for (const peerId of [...dirtyPeers]) {
    const messages = conversationCache.get(peerId) ?? [];
    ops.push(
      AsyncStorage.setItem(conversationKey(scope, peerId), JSON.stringify(messages.slice(0, MAX_CACHED_MESSAGES))),
    );
    dirtyPeers.delete(peerId);
  }
  if (ops.length) await Promise.all(ops.map((p) => p.catch(() => undefined)));
}

function schedulePersist() {
  if (!activeScope) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void writePersistNow();
  }, PERSIST_DEBOUNCE_MS);
}

export async function flushChatStorePersist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await writePersistNow();
}

export async function hydrateChatStore(scope: string) {
  if (activeScope === scope && hydratedScope === scope) {
    return;
  }
  if (activeScope === scope && hydratePromise) {
    return hydratePromise;
  }
  const generation = ++hydrationGeneration;
  const previousScope = activeScope;
  activeScope = scope;
  if (previousScope !== scope) {
    inboxCache = [];
    conversationCache.clear();
    draftsByPeerId.clear();
    hydratedPeers.clear();
    dirtyPeers.clear();
    removedConversations.clear();
    inboxDirty = false;
    draftsDirty = false;
    hydratedScope = null;
  }

  hydratePromise = (async () => {
    try {
      await migrateLegacyIfNeeded(scope);
      if (generation !== hydrationGeneration || activeScope !== scope) return;
      const [inboxRaw, draftsRaw] = await Promise.all([
        AsyncStorage.getItem(inboxKey(scope)),
        AsyncStorage.getItem(draftsKey(scope)),
      ]);
      if (generation !== hydrationGeneration || activeScope !== scope) return;
      if (inboxRaw) {
        try {
          const parsed = JSON.parse(inboxRaw) as unknown;
          if (Array.isArray(parsed)) inboxCache = parsed as CachedConversation[];
        } catch { /* blob inválido */ }
      }
      if (draftsRaw) {
        try {
          const parsed = JSON.parse(draftsRaw) as Record<string, string>;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            draftsByPeerId.clear();
            for (const [peerId, draft] of Object.entries(parsed)) {
              if (typeof draft === "string" && draft) draftsByPeerId.set(peerId, draft);
            }
          }
        } catch { /* blob inválido */ }
      }
      hydratedScope = scope;
      notifyInboxListeners();
    } catch {
      if (generation === hydrationGeneration && activeScope === scope) {
        hydratedScope = scope;
      }
    } finally {
      if (generation === hydrationGeneration) hydratePromise = null;
    }
  })();

  return hydratePromise;
}

export async function hydrateConversation(scope: string, peerId: string) {
  if (!peerId) return;
  if (activeScope !== scope) await hydrateChatStore(scope);
  if (hydratedPeers.has(peerId) && conversationCache.has(peerId)) return;
  const inMemory = conversationCache.get(peerId);
  try {
    const raw = await AsyncStorage.getItem(conversationKey(scope, peerId));
    if (activeScope !== scope) return;
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      const fromDisk = Array.isArray(parsed)
        ? expireStalePendingMessages(parsed as CachedChatMessage[]).slice(0, MAX_CACHED_MESSAGES)
        : [];
      if (inMemory && inMemory.length > 0) {
        let merged = inMemory;
        for (const row of fromDisk) merged = mergeCachedMessage(merged, row);
        conversationCache.set(peerId, merged.slice(0, MAX_CACHED_MESSAGES));
      } else {
        conversationCache.set(peerId, fromDisk);
      }
    } else if (!conversationCache.has(peerId)) {
      conversationCache.set(peerId, []);
    }
    hydratedPeers.add(peerId);
  } catch {
    if (!conversationCache.has(peerId)) conversationCache.set(peerId, []);
    hydratedPeers.add(peerId);
  }
}

export function getCachedInbox() {
  return inboxCache;
}

export function setCachedInbox(items: CachedConversation[]) {
  inboxCache = items.slice(0, MAX_INBOX);
  inboxDirty = true;
  schedulePersist();
  notifyInboxListeners();
}

export function subscribeInbox(listener: (items: CachedConversation[]) => void) {
  inboxListeners.add(listener);
  listener(inboxCache);
  return () => {
    inboxListeners.delete(listener);
  };
}

export function markInboxConversationRead(otherId: string) {
  let changed = false;
  inboxCache = inboxCache.map((item) => {
    if (item.otherId !== otherId || item.unread === 0) return item;
    changed = true;
    return { ...item, unread: 0 };
  });
  if (changed) {
    inboxDirty = true;
    schedulePersist();
    notifyInboxListeners();
  }
}

/** Recalcula la vista previa tras eliminar u ocultar; sin mensajes, la conversación sale de la bandeja. */
export function syncInboxPreview(otherId: string, messages: readonly CachedChatMessage[], myUserId: string) {
  const current = inboxCache.find((item) => item.otherId === otherId);
  if (!current) return;
  const last = messages[0];
  if (!last) {
    inboxCache = inboxCache.filter((item) => item.otherId !== otherId);
  } else {
    const fromMe = last.sender_id === myUserId;
    const lastStatus = fromMe ? messageStatus(last) : null;
    inboxCache = inboxCache
      .map((item) =>
        item.otherId === otherId
          ? {
              ...item,
              lastBody: messagePreviewText(last),
              lastAt: last.created_at,
              lastMessageId: last.id,
              lastFromMe: fromMe,
              lastStatus,
            }
          : item,
      )
      .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
  }
  inboxDirty = true;
  schedulePersist();
  notifyInboxListeners();
}

/**
 * Conversaciones eliminadas en este dispositivo y la fecha de su último mensaje. Evita que una
 * recarga iniciada antes de eliminarlas (o un evento atrasado) las devuelva a la lista.
 */
const removedConversations = new Map<string, string>();

export function isRemovedConversation(otherId: string, lastAt: string) {
  const removedAt = removedConversations.get(otherId);
  return removedAt !== undefined && lastAt <= removedAt;
}

/** Quita la conversación de memoria y disco. Devuelve cómo restaurarla si el servidor falla. */
export function removeCachedConversation(otherId: string) {
  const conversation = inboxCache.find((item) => item.otherId === otherId);
  const messages = conversationCache.get(otherId) ?? [];
  const draft = draftsByPeerId.get(otherId);
  const lastAt = [conversation?.lastAt, messages[0]?.created_at].filter((value): value is string => Boolean(value)).sort().pop();
  if (lastAt) removedConversations.set(otherId, lastAt);
  setCachedConversation(otherId, []);
  clearDraft(otherId);
  setCachedInbox(inboxCache.filter((item) => item.otherId !== otherId));
  return () => {
    removedConversations.delete(otherId);
    setCachedConversation(otherId, messages);
    if (draft) setDraft(otherId, draft);
    if (conversation && !inboxCache.some((item) => item.otherId === otherId)) {
      setCachedInbox([...inboxCache, conversation].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)));
    }
  };
}

/**
 * Une la bandeja del servidor con la local. `before` es la bandeja al empezar la petición: lo que
 * cambió después (Realtime) se conserva, y lo que el servidor ya no devuelve desaparece.
 */
export function mergeInboxFromServer(
  current: readonly CachedConversation[],
  incoming: readonly CachedConversation[],
  before: readonly CachedConversation[],
  pageSize: number,
): CachedConversation[] {
  const previous = new Map(before.map((item) => [item.otherId, item]));
  const local = new Map(current.map((item) => [item.otherId, item]));
  const result = new Map<string, CachedConversation>();
  for (const server of incoming) {
    if (isRemovedConversation(server.otherId, server.lastAt)) continue;
    const existing = local.get(server.otherId);
    if (!existing) {
      result.set(server.otherId, server);
      continue;
    }
    const existingTime = new Date(existing.lastAt).getTime();
    const serverTime = new Date(server.lastAt).getTime();
    let next = server;
    if (existing.lastMessageId && existing.lastMessageId === server.lastMessageId) {
      next = { ...server, lastStatus: advanceStatus(existing.lastStatus, server.lastStatus ?? null) };
    } else if (existingTime > serverTime) {
      next = {
        ...server,
        lastBody: existing.lastBody,
        lastAt: existing.lastAt,
        lastMessageId: existing.lastMessageId ?? server.lastMessageId,
        lastFromMe: existing.lastFromMe ?? server.lastFromMe,
        lastStatus: existing.lastStatus ?? server.lastStatus,
      };
    }
    if (existing.unread === 0 && next.unread > 0 && existingTime >= serverTime) next = { ...next, unread: 0 };
    result.set(server.otherId, next);
  }
  const oldestReturned = incoming.length >= pageSize ? incoming.reduce((oldest, item) => (item.lastAt < oldest ? item.lastAt : oldest), incoming[0].lastAt) : null;
  for (const item of current) {
    if (result.has(item.otherId) || isRemovedConversation(item.otherId, item.lastAt)) continue;
    const beyondPage = oldestReturned !== null && item.lastAt < oldestReturned;
    const changedMeanwhile = previous.get(item.otherId)?.lastAt !== item.lastAt;
    const unsent = item.lastStatus === "sending" || item.lastStatus === "failed";
    if (beyondPage || changedMeanwhile || unsent) result.set(item.otherId, item);
  }
  return [...result.values()].sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime());
}

export function getUnreadConversationsCount() {
  return inboxCache.reduce((sum, item) => sum + (item.unread > 0 ? 1 : 0), 0);
}

export function getCachedMessagesSync(otherId: string) {
  return conversationCache.get(otherId) ?? [];
}

export async function getCachedConversation(otherId: string) {
  if (activeScope && !hydratedPeers.has(otherId)) {
    await hydrateConversation(activeScope, otherId);
  }
  return conversationCache.get(otherId) ?? [];
}

export function setCachedConversation(otherId: string, messages: CachedChatMessage[]) {
  conversationCache.set(otherId, messages.slice(0, MAX_CACHED_MESSAGES));
  hydratedPeers.add(otherId);
  dirtyPeers.add(otherId);
  schedulePersist();
}

export function getDraft(otherId: string) {
  return draftsByPeerId.get(otherId) ?? "";
}

export function setDraft(otherId: string, draft: string) {
  if (draft) draftsByPeerId.set(otherId, draft);
  else draftsByPeerId.delete(otherId);
  draftsDirty = true;
  schedulePersist();
  notifyInboxListeners();
}

export function clearDraft(otherId: string) {
  draftsByPeerId.delete(otherId);
  draftsDirty = true;
  schedulePersist();
  notifyInboxListeners();
}

function mergeMessageFields(local: CachedChatMessage | undefined, incoming: CachedChatMessage): CachedChatMessage {
  if (!local) return { ...incoming, pending: false };
  return {
    ...local,
    ...incoming,
    media_url: incoming.media_url ?? local.media_url,
    audio_url: incoming.audio_url ?? local.audio_url,
    reply_to_body: incoming.reply_to_body ?? local.reply_to_body,
    reply_to_sender_id: incoming.reply_to_sender_id ?? local.reply_to_sender_id,
    delivered_at: incoming.delivered_at ?? local.delivered_at,
    read_at: incoming.read_at ?? local.read_at,
    pending: false,
    mutationStatus: incoming.mutationStatus ?? (incoming.pending ? local.mutationStatus : undefined),
  };
}

export function mergeCachedMessage(messages: CachedChatMessage[], message: CachedChatMessage) {
  const byId = messages.findIndex((item) => item.id === message.id);
  if (byId >= 0) {
    const next = [...messages];
    next[byId] = mergeMessageFields(messages[byId], message);
    return next;
  }
  const byClientId = message.client_message_id
    ? messages.findIndex((item) => item.client_message_id === message.client_message_id)
    : -1;
  if (byClientId >= 0) {
    const next = [...messages];
    next[byClientId] = mergeMessageFields(messages[byClientId], message);
    return next;
  }
  // Sin recorte: el límite es solo de la caché (setCachedConversation). Recortar aquí
  // descartaba el historial recién cargado al pasar de 80 mensajes.
  return [message, ...messages].sort(byNewestFirst);
}

function byNewestFirst(a: CachedChatMessage, b: CachedChatMessage) {
  if (a.created_at === b.created_at) return 0;
  return a.created_at < b.created_at ? 1 : -1;
}

/** Une varias filas de una vez: O(n log n) y conserva la identidad de las que no cambian. */
export function mergeCachedMessages<T extends CachedChatMessage>(messages: T[], incoming: readonly T[]): T[] {
  if (incoming.length === 0) return messages;
  const next = [...messages];
  const byId = new Map<string, number>();
  const byClientId = new Map<string, number>();
  next.forEach((item, index) => {
    byId.set(item.id, index);
    if (item.client_message_id) byClientId.set(item.client_message_id, index);
  });
  let changed = false;
  for (const row of incoming) {
    const index = byId.get(row.id) ?? (row.client_message_id ? byClientId.get(row.client_message_id) : undefined);
    if (index === undefined) {
      byId.set(row.id, next.length);
      if (row.client_message_id) byClientId.set(row.client_message_id, next.length);
      next.push({ ...row, pending: false });
      changed = true;
      continue;
    }
    const merged = mergeMessageFields(next[index], row) as T;
    if (isSameMessageContent(next[index], merged)) continue;
    next[index] = merged;
    byId.set(row.id, index);
    changed = true;
  }
  return changed ? next.sort(byNewestFirst) : messages;
}

function isSameMessageContent(a: CachedChatMessage, b: CachedChatMessage) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof CachedChatMessage>;
  for (const key of keys) {
    const left = a[key] ?? null;
    const right = b[key] ?? null;
    if (left === right) continue;
    if (key === "pending" && !left && !right) continue;
    if (typeof left === "object" && typeof right === "object" && JSON.stringify(left) === JSON.stringify(right)) continue;
    return false;
  }
  return true;
}

export function replaceCachedMessage(messages: CachedChatMessage[], message: CachedChatMessage) {
  return mergeCachedMessage(messages, message);
}

export function isSameMessageGroup(current: CachedChatMessage, previous?: CachedChatMessage) {
  if (!previous || current.sender_id !== previous.sender_id) return false;
  return Math.abs(new Date(current.created_at).getTime() - new Date(previous.created_at).getTime()) <= 2 * 60 * 1000;
}

export function formatChatDateLabel(value: string, now = new Date()) {
  const date = new Date(value);
  const startOfDay = (input: Date) => new Date(input.getFullYear(), input.getMonth(), input.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (days === 0) return "HOY";
  if (days === 1) return "AYER";
  return date.toLocaleDateString([], { day: "2-digit", month: "short" }).toUpperCase();
}

export function getNewestMessageTimestamp(messages: CachedChatMessage[]) {
  if (!messages.length) return null;
  let newest = messages[0].created_at;
  for (const message of messages) {
    if (message.created_at > newest) newest = message.created_at;
    if (message.updated_at && message.updated_at > newest) newest = message.updated_at;
  }
  return newest;
}

export function clearChatStore() {
  inboxCache = [];
  conversationCache.clear();
  draftsByPeerId.clear();
  hydratedPeers.clear();
  dirtyPeers.clear();
  removedConversations.clear();
  inboxDirty = false;
  draftsDirty = false;
  activeScope = null;
  hydratedScope = null;
  hydratePromise = null;
  hydrationGeneration += 1;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
}
