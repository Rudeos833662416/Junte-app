import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/** null mientras se comprueba. Solo decide qué se muestra: los permisos reales los aplica la base de datos. */
export function useIsAdmin(userId: string | undefined) {
  const [result, setResult] = useState<{ userId: string; isAdmin: boolean } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    void supabase.from("profiles").select("is_admin").eq("id", userId).maybeSingle().then(({ data }) => {
      if (!disposed) setResult({ userId, isAdmin: Boolean(data?.is_admin) });
    });
    return () => {
      disposed = true;
    };
  }, [userId]);
  return result && result.userId === userId ? result.isAdmin : null;
}
