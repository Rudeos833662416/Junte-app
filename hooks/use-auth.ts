import { mapUser, reuseUserIfUnchanged, type SocialUser } from "@/lib/auth-user";
import { getNetworkState, mapSupabaseErrorToUserMessage } from "@/lib/network-state";
import { clearPushTokenForLogout } from "@/lib/push-notifications";
import { readStoredSession, supabase } from "@/lib/supabase";
import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type { SocialUser } from "@/lib/auth-user";

type UseAuthOptions = {
  autoFetch?: boolean;
};

function isNetworkishAuthFailure(error: unknown): boolean {
  if (error instanceof Error && error.name === "AuthRetryableFetchError") return true;
  const mapped = mapSupabaseErrorToUserMessage(error);
  if (mapped.retryable && /conexión|internet|tardando|servicio/i.test(mapped.message)) return true;
  const text =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : String(error ?? "");
  return /failed to fetch|network request failed|network error|offline|internet|timeout|timed out|enotfound|econn|unreachable/i.test(
    text,
  );
}

export function useAuth(options?: UseAuthOptions) {
  const { autoFetch = true } = options ?? {};
  const [user, setUser] = useState<SocialUser | null>(null);
  const [loading, setLoading] = useState(autoFetch);
  const [error, setError] = useState<Error | null>(null);
  const [sessionNetworkError, setSessionNetworkError] = useState(false);
  const userRef = useRef<SocialUser | null>(null);
  userRef.current = user;

  const applySession = useCallback((session: Session | null) => {
    setUser((previous) =>
      reuseUserIfUnchanged(previous, session?.user ? mapUser(session.user, session) : null),
    );
  }, []);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      // Con el token caducado, getSession() puede tardar 30 s sin internet: se entra ya con la sesión guardada.
      const stored = await readStoredSession();
      if (stored?.expires_at && stored.expires_at * 1000 < Date.now()) {
        applySession(stored);
        setLoading(false);
      }
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      applySession(data.session);
      setSessionNetworkError(false);
    } catch (cause) {
      const nextError = cause instanceof Error ? cause : new Error("No se pudo comprobar la sesión");
      setError(nextError);
      if (isNetworkishAuthFailure(cause)) {
        const stored = await readStoredSession();
        applySession(stored);
        setSessionNetworkError(Boolean(stored));
      } else {
        setSessionNetworkError(false);
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  const logout = useCallback(async () => {
    try {
      await clearPushTokenForLogout();
    } catch { /* offline ok */ }
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setUser(null);
      setSessionNetworkError(false);
      setError(signOutError);
      throw signOutError;
    }
    setUser(null);
    setSessionNetworkError(false);
    setError(null);
  }, []);

  useEffect(() => {
    if (!autoFetch) {
      setLoading(false);
      return;
    }
    void refresh();
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      void (async () => {
        if (!session && event !== "INITIAL_SESSION" && event !== "SIGNED_IN") {
          const net = await getNetworkState();
          if (net === "offline" && userRef.current) {
            setSessionNetworkError(true);
            setLoading(false);
            return;
          }
        }
        // Al arrancar sin internet llega INITIAL_SESSION con null aunque la sesión siga guardada.
        const stored = session || event === "SIGNED_OUT" ? null : await readStoredSession();
        applySession(session ?? stored);
        if (session) setSessionNetworkError(false);
        else if (stored) setSessionNetworkError(true);
        setLoading(false);
      })();
    });
    return () => data.subscription.unsubscribe();
  }, [applySession, autoFetch, refresh]);

  const isAuthenticated = useMemo(() => Boolean(user), [user]);

  return {
    user,
    loading,
    error,
    sessionNetworkError,
    isAuthenticated,
    refresh,
    logout,
  };
}
