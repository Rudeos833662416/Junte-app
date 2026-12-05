import { mapUser, reuseUserIfUnchanged, type SocialUser } from "@/lib/auth-user";
import { clearPushTokenForLogout } from "@/lib/push-notifications";
import { supabase } from "@/lib/supabase";
import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useState } from "react";

export type { SocialUser } from "@/lib/auth-user";

type UseAuthOptions = {
  autoFetch?: boolean;
};

export function useAuth(options?: UseAuthOptions) {
  const { autoFetch = true } = options ?? {};
  const [user, setUser] = useState<SocialUser | null>(null);
  const [loading, setLoading] = useState(autoFetch);
  const [error, setError] = useState<Error | null>(null);

  const applySession = useCallback((session: Session | null) => {
    setUser((previous) =>
      reuseUserIfUnchanged(previous, session?.user ? mapUser(session.user, session) : null),
    );
  }, []);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      applySession(data.session);
    } catch (cause) {
      const nextError = cause instanceof Error ? cause : new Error("No se pudo comprobar la sesión");
      setError(nextError);
      setUser(null);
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
      setError(signOutError);
      throw signOutError;
    }
    setUser(null);
  }, []);

  useEffect(() => {
    if (!autoFetch) {
      setLoading(false);
      return;
    }

    void refresh();
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
      setLoading(false);
    });

    return () => data.subscription.unsubscribe();
  }, [applySession, autoFetch, refresh]);

  const isAuthenticated = useMemo(() => Boolean(user), [user]);

  return {
    user,
    loading,
    error,
    isAuthenticated,
    refresh,
    logout,
  };
}
