/**
 * Carga y cachea la foto de perfil que se muestra en la tarjeta inferior del mapa.
 * Lógica pura (sin Supabase ni React) para poder probarla; el cliente real se conecta en
 * lib/map-profile-avatar-client.ts.
 */
export type MapProfileAvatarFetchers = {
  /** Foto del propio usuario ("Tú"). */
  fetchSelf: (userId: string) => Promise<string | null>;
  /** Foto de otro usuario visible para quien mira (amigos / perfiles públicos). */
  fetchOther: (userId: string) => Promise<string | null>;
};

type Entry = { url: string | null; at: number };

export function createMapProfileAvatarLoader(
  fetchers: MapProfileAvatarFetchers,
  options: { ttlMs?: number; now?: () => number } = {},
) {
  const ttlMs = options.ttlMs ?? 2 * 60 * 1000;
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, Entry>();
  const inFlight = new Map<string, Promise<string | null>>();
  const listeners = new Set<(revision: number) => void>();
  let revision = 0;

  const fresh = (entry: Entry | undefined) => (entry && now() - entry.at < ttlMs ? entry : undefined);

  return {
    /** undefined = aún no se sabe; null = se sabe que no tiene foto. */
    peek(userId: string): string | null | undefined {
      return cache.get(userId)?.url;
    },
    load(userId: string, selfUserId: string | null): Promise<string | null> {
      const cached = fresh(cache.get(userId));
      if (cached) return Promise.resolve(cached.url);
      const pending = inFlight.get(userId);
      if (pending) return pending;

      const request = (async () => {
        try {
          const raw = userId === selfUserId ? await fetchers.fetchSelf(userId) : await fetchers.fetchOther(userId);
          const url = typeof raw === "string" && raw.trim() ? raw.trim() : null;
          cache.set(userId, { url, at: now() });
          return url;
        } catch {
          // Sin red o sin permiso: no se cachea el fallo y se muestra el respaldo con iniciales.
          return null;
        }
      })().finally(() => {
        inFlight.delete(userId);
      });
      inFlight.set(userId, request);
      return request;
    },
    invalidate(userId?: string) {
      if (userId) cache.delete(userId);
      else cache.clear();
      revision += 1;
      for (const listener of listeners) {
        try {
          listener(revision);
        } catch {
          /* ignore */
        }
      }
    },
    getRevision() {
      return revision;
    },
    subscribe(listener: (revision: number) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Iniciales para el respaldo cuando no hay foto: "Ana Pérez" -> "AP", "Tú" -> "T". */
export function profileInitials(name: string | null | undefined): string {
  const words = (name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "?";
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? "");
  return letters.join("").toLocaleUpperCase("es") || "?";
}
