import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState, type AppStateStatus } from "react-native";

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

export type CachedConversation = {
  otherId: string;
  name: string;
  avatarUrl: string | null;
  lastBody: string;
  lastAt: string;
  unread: number;
};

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
let appStateBound = false;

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

function ensureAppStateFlush() {
  if (appStateBound) return;
  appStateBound = true;
  AppState.addEventListener("change", (next: AppStateStatus) => {
    if (next === "background" || next === "inactive") void flushChatStorePersist();
  });
}

export async function hydrateChatStore(scope: string) {
  ensureAppStateFlush();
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
  return [message, ...messages].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, MAX_CACHED_MESSAGES);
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
  inboxDirty = false;
  draftsDirty = false;
  activeScope = null;
  hydratedScope = null;
  hydratePromise = null;
  hydrationGeneration += 1;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
}
