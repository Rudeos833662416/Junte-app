import AsyncStorage from "@react-native-async-storage/async-storage";

/** Última copia conocida del perfil propio: permite pintar foto y nombre al abrir la app sin internet. */
export type OwnProfile = {
  name: string;
  bio: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  nameLastChangedAt: string | null;
};

const KEY_PREFIX = "junta2:own-profile:v1:";
const memory = new Map<string, Partial<OwnProfile>>();
const listeners = new Set<(userId: string, profile: Partial<OwnProfile>) => void>();
let authCleanupBound = false;

export function peekOwnProfile(userId: string | undefined): Partial<OwnProfile> | null {
  return userId ? memory.get(userId) ?? null : null;
}

export async function loadOwnProfile(userId: string): Promise<Partial<OwnProfile> | null> {
  void bindOwnProfileToAuthSignOut();
  const known = memory.get(userId);
  if (known) return known;
  try {
    const raw = await AsyncStorage.getItem(`${KEY_PREFIX}${userId}`);
    const parsed = raw ? (JSON.parse(raw) as Partial<OwnProfile>) : null;
    // Lo que haya llegado de la red mientras se leía el disco es más reciente.
    if (parsed && typeof parsed === "object") memory.set(userId, { ...parsed, ...memory.get(userId) });
  } catch {
    // Una copia dañada no debe bloquear la pantalla.
  }
  return memory.get(userId) ?? null;
}

export async function saveOwnProfile(userId: string, patch: Partial<OwnProfile>) {
  await loadOwnProfile(userId);
  const next = { ...memory.get(userId), ...patch };
  memory.set(userId, next);
  for (const listener of listeners) listener(userId, next);
  await AsyncStorage.setItem(`${KEY_PREFIX}${userId}`, JSON.stringify(next)).catch(() => undefined);
}

export function subscribeOwnProfile(listener: (userId: string, profile: Partial<OwnProfile>) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function clearOwnProfiles() {
  const keys = [...memory.keys()].map((userId) => `${KEY_PREFIX}${userId}`);
  memory.clear();
  await Promise.all(keys.map((key) => AsyncStorage.removeItem(key).catch(() => undefined)));
}

async function bindOwnProfileToAuthSignOut() {
  if (authCleanupBound) return;
  authCleanupBound = true;
  try {
    const { supabase } = await import("./supabase");
    supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") void clearOwnProfiles();
    });
  } catch {
    authCleanupBound = false;
  }
}
