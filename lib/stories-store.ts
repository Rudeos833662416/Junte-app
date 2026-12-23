import AsyncStorage from "@react-native-async-storage/async-storage";

export type StoryItem = {
  id: number;
  /** Id de la publicación en la cola: enlaza la fila real con la copia local. */
  client_id?: string | null;
  user_id: string;
  media_url: string | null;
  media_type: "image" | "video" | "text";
  audio_url: string | null;
  audio_name: string | null;
  music_title?: string | null;
  caption: string | null;
  visibility: "friends" | "public";
  privacy?: import("./story-privacy-settings").StoryPrivacyMode | "all_friends" | "close_friends" | "public";
  excluded_user_ids?: string[] | null;
  included_user_ids?: string[] | null;
  created_at: string;
  expires_at: string;
  user_name?: string;
  avatar_url?: string | null;
  text_content?: string | null;
  text_background_color?: string | null;
  text_font_family?: string | null;
  trim_start_sec?: number | null;
  trim_end_sec?: number | null;
  is_muted?: boolean | null;
  isOptimistic?: boolean;
};

export type GroupedStoryUser = {
  userId: string;
  userName: string;
  avatarUrl: string | null;
  isSelf: boolean;
  stories: StoryItem[];
  latestCreatedAt: string;
};

type StoryGroupsListener = (groups: GroupedStoryUser[]) => void;

const KEY_PREFIX = "junta2:stories-store:v1:";

let cachedGroups: GroupedStoryUser[] = [];
const listeners = new Set<StoryGroupsListener>();
let activeScope: string | null = null;
/** Solo se persiste tras hidratar el ámbito activo: así nunca se pisa lo guardado con una lista vacía. */
let hydratedScope: string | null = null;
let hydrationGeneration = 0;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let authCleanupBound = false;

/** Lo que se guarda en disco: sin optimistas (rutas locales que ya no existirán) ni Estados vencidos. */
export function sanitizeGroupsForPersistence(groups: GroupedStoryUser[], now: number = Date.now()): GroupedStoryUser[] {
  const result: GroupedStoryUser[] = [];
  for (const group of groups) {
    const stories = group.stories.filter((story) => story.id > 0 && !story.isOptimistic && new Date(story.expires_at).getTime() > now);
    if (stories.length > 0) result.push({ ...group, stories });
  }
  return result;
}

function cancelPersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
}

function schedulePersist() {
  const scope = activeScope;
  if (!scope || hydratedScope !== scope) return;
  cancelPersist();
  persistTimer = setTimeout(() => {
    persistTimer = null;
    // El ámbito se comprueba de nuevo: si el usuario cambió o cerró sesión entre medias, no se escribe.
    if (activeScope !== scope || hydratedScope !== scope) return;
    void AsyncStorage.setItem(`${KEY_PREFIX}${scope}`, JSON.stringify(sanitizeGroupsForPersistence(cachedGroups))).catch(() => undefined);
  }, 50);
}

function notify() {
  listeners.forEach((listener) => listener(cachedGroups));
}

export async function hydrateStoryStore(scope: string) {
  const generation = ++hydrationGeneration;
  void bindStoryStoreToAuthSignOut();
  if (activeScope !== scope) {
    cancelPersist();
    activeScope = scope;
    hydratedScope = null;
    cachedGroups = [];
    notify();
  }
  try {
    const raw = await AsyncStorage.getItem(`${KEY_PREFIX}${scope}`);
    if (generation !== hydrationGeneration || activeScope !== scope) return;
    if (raw) {
      const parsed = JSON.parse(raw) as GroupedStoryUser[];
      if (Array.isArray(parsed) && cachedGroups.length === 0) {
        cachedGroups = sanitizeGroupsForPersistence(parsed);
        notify();
      }
    }
  } catch {
    // Un snapshot corrupto no debe bloquear la pantalla.
  } finally {
    if (generation === hydrationGeneration && activeScope === scope) hydratedScope = scope;
  }
}

/**
 * Limpia la caché en memoria y el snapshot guardado. Sin argumento limpia el ámbito activo;
 * con `scope` borra solo el de ese usuario. Se invoca al cerrar sesión.
 */
export async function clearStoryStore(scope?: string) {
  const target = scope ?? activeScope;
  hydrationGeneration += 1;
  cancelPersist();
  if (!scope || scope === activeScope) {
    activeScope = null;
    hydratedScope = null;
    cachedGroups = [];
    notify();
  }
  if (target) await AsyncStorage.removeItem(`${KEY_PREFIX}${target}`).catch(() => undefined);
}

/** Enlaza la limpieza al evento SIGNED_OUT de Supabase Auth (idempotente, import diferido y tolerante a fallos). */
export async function bindStoryStoreToAuthSignOut() {
  if (authCleanupBound) return;
  authCleanupBound = true;
  try {
    const { supabase } = await import("./supabase");
    supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") void clearStoryStore();
    });
  } catch {
    authCleanupBound = false;
  }
}

export function getCachedStoryGroups() {
  return cachedGroups;
}

export function setCachedStoryGroups(groups: GroupedStoryUser[]) {
  cachedGroups = groups;
  schedulePersist();
  notify();
}

export function subscribeStoryGroups(listener: StoryGroupsListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
