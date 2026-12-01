import AsyncStorage from "@react-native-async-storage/async-storage";

/** Modos globales de privacidad de Estados (WhatsApp-like). */
export type StoryPrivacyMode = "everyone" | "friends" | "friends_except" | "only_share_with";

export interface StoryPrivacySettings {
  mode: StoryPrivacyMode;
  /** Usado en `friends_except`: amigos a los que se ocultan los estados. */
  excludedUserIds: string[];
  /** Usado en `only_share_with`: únicos amigos que pueden ver los estados. */
  includedUserIds: string[];
  updatedAt: string;
}

export const DEFAULT_STORY_PRIVACY: StoryPrivacySettings = {
  mode: "friends",
  excludedUserIds: [],
  includedUserIds: [],
  updatedAt: new Date(0).toISOString(),
};

const STORAGE_PREFIX = "junta2:story-privacy-settings:v2";

/** Valores legacy de privacidad que aún pueden existir en filas antiguas. */
type LegacyStoryPrivacy = "all_friends" | "close_friends" | "public" | string;

export function storyPrivacyStorageKey(userId: string) {
  return `${STORAGE_PREFIX}:${userId}`;
}

export function isStoryPrivacyMode(value: unknown): value is StoryPrivacyMode {
  return value === "everyone" || value === "friends" || value === "friends_except" || value === "only_share_with";
}

/** Normaliza valores legacy y nuevos al contrato actual. */
export function normalizeStoryPrivacyMode(value: unknown): StoryPrivacyMode {
  if (isStoryPrivacyMode(value)) return value;
  if (value === "public") return "everyone";
  if (value === "all_friends" || value === "close_friends") return "friends";
  return "friends";
}

export function createStoryPrivacySettings(
  partial?: Partial<StoryPrivacySettings> & { mode?: StoryPrivacyMode | LegacyStoryPrivacy },
): StoryPrivacySettings {
  const mode = normalizeStoryPrivacyMode(partial?.mode ?? DEFAULT_STORY_PRIVACY.mode);
  const excluded = Array.isArray(partial?.excludedUserIds)
    ? [...new Set(partial!.excludedUserIds.filter((id) => typeof id === "string" && id.length > 0))]
    : [];
  const included = Array.isArray(partial?.includedUserIds)
    ? [...new Set(partial!.includedUserIds.filter((id) => typeof id === "string" && id.length > 0))]
    : [];

  return {
    mode,
    excludedUserIds: mode === "friends_except" ? excluded : [],
    includedUserIds: mode === "only_share_with" ? included : [],
    updatedAt: partial?.updatedAt ?? new Date().toISOString(),
  };
}

export async function loadStoryPrivacySettings(userId: string): Promise<StoryPrivacySettings> {
  if (!userId) return { ...DEFAULT_STORY_PRIVACY };
  try {
    const raw = await AsyncStorage.getItem(storyPrivacyStorageKey(userId));
    if (!raw) {
      const legacy = await AsyncStorage.getItem(`junta2:story-privacy:v1:${userId}`);
      if (legacy) {
        return createStoryPrivacySettings({ mode: normalizeStoryPrivacyMode(legacy) });
      }
      return { ...DEFAULT_STORY_PRIVACY, updatedAt: new Date().toISOString() };
    }
    const parsed = JSON.parse(raw) as Partial<StoryPrivacySettings>;
    return createStoryPrivacySettings(parsed);
  } catch {
    return { ...DEFAULT_STORY_PRIVACY, updatedAt: new Date().toISOString() };
  }
}

export async function saveStoryPrivacySettings(
  userId: string,
  settings: StoryPrivacySettings,
): Promise<StoryPrivacySettings> {
  const next = createStoryPrivacySettings({ ...settings, updatedAt: new Date().toISOString() });
  await AsyncStorage.setItem(storyPrivacyStorageKey(userId), JSON.stringify(next));
  return next;
}

/** Mapea el modo global a la columna `visibility` legacy de stories. */
export function storyVisibilityFromPrivacy(mode: StoryPrivacyMode): "public" | "friends" {
  return mode === "everyone" ? "public" : "friends";
}

/**
 * ¿Puede `viewerId` ver un estado del autor según la regla de privacidad?
 * El autor siempre puede ver el suyo.
 */
export function canViewerSeeStory(params: {
  authorId: string;
  viewerId: string;
  mode: StoryPrivacyMode | LegacyStoryPrivacy;
  excludedUserIds?: string[] | null;
  includedUserIds?: string[] | null;
  authorFriendIds: ReadonlySet<string> | readonly string[];
}): boolean {
  const { authorId, viewerId } = params;
  if (!viewerId) return false;
  if (authorId === viewerId) return true;

  const mode = normalizeStoryPrivacyMode(params.mode);
  const friendSet =
    params.authorFriendIds instanceof Set
      ? params.authorFriendIds
      : new Set(params.authorFriendIds);
  const isFriend = friendSet.has(viewerId);
  const excluded = new Set(params.excludedUserIds ?? []);
  const included = new Set(params.includedUserIds ?? []);

  switch (mode) {
    case "everyone":
      return true;
    case "friends":
      return isFriend;
    case "friends_except":
      return isFriend && !excluded.has(viewerId);
    case "only_share_with":
      return included.has(viewerId);
    default:
      return isFriend;
  }
}

/**
 * Filtra destinatarios de notificación push / activities para un nuevo estado.
 * Nunca incluye al autor.
 */
export function filterStoryNotificationRecipients(params: {
  authorId: string;
  candidateUserIds: readonly string[];
  mode: StoryPrivacyMode | LegacyStoryPrivacy;
  excludedUserIds?: string[] | null;
  includedUserIds?: string[] | null;
  authorFriendIds: ReadonlySet<string> | readonly string[];
}): string[] {
  const friendSet =
    params.authorFriendIds instanceof Set
      ? params.authorFriendIds
      : new Set(params.authorFriendIds);

  return [...new Set(params.candidateUserIds)].filter(
    (viewerId) =>
      viewerId !== params.authorId &&
      canViewerSeeStory({
        authorId: params.authorId,
        viewerId,
        mode: params.mode,
        excludedUserIds: params.excludedUserIds,
        includedUserIds: params.includedUserIds,
        authorFriendIds: friendSet,
      }),
  );
}

export function storyPrivacyModeLabel(mode: StoryPrivacyMode): string {
  switch (mode) {
    case "everyone":
      return "Todos";
    case "friends":
      return "Amigos";
    case "friends_except":
      return "Amigos excepto…";
    case "only_share_with":
      return "Compartir solo con…";
    default:
      return "Amigos";
  }
}

export function storyPrivacySummary(settings: StoryPrivacySettings): string {
  switch (settings.mode) {
    case "everyone":
      return "Todos pueden ver tus estados";
    case "friends":
      return "Solo tus amigos";
    case "friends_except": {
      const n = settings.excludedUserIds.length;
      return n === 0 ? "Amigos excepto… (ninguno excluido)" : `${n} amigo${n === 1 ? "" : "s"} excluido${n === 1 ? "" : "s"}`;
    }
    case "only_share_with": {
      const n = settings.includedUserIds.length;
      return n === 0 ? "Compartir solo con… (nadie seleccionado)" : `${n} amigo${n === 1 ? "" : "s"} seleccionado${n === 1 ? "" : "s"}`;
    }
    default:
      return "Solo tus amigos";
  }
}
