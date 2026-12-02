import type { Session, User as SupabaseUser } from "@supabase/supabase-js";

export type SocialUser = {
  id: string;
  openId: string;
  name: string;
  email: string;
  loginMethod: "email" | "oauth";
  lastSignedIn: Date;
};

export function mapUser(user: SupabaseUser, session?: Session | null): SocialUser {
  const metadata = user.user_metadata ?? {};
  const email = user.email ?? "";
  const displayName =
    (typeof metadata.full_name === "string" && metadata.full_name) ||
    (typeof metadata.name === "string" && metadata.name) ||
    email.split("@")[0] ||
    "Usuario";

  return {
    id: user.id,
    openId: user.id,
    name: displayName,
    email,
    loginMethod: metadata.provider && metadata.provider !== "email" ? "oauth" : "email",
    lastSignedIn: new Date(session?.user.last_sign_in_at ?? user.last_sign_in_at ?? Date.now()),
  };
}

/**
 * Conserva la MISMA referencia de usuario cuando no cambió nada relevante.
 * Supabase emite onAuthStateChange también en TOKEN_REFRESHED y al volver a primer plano;
 * si cada evento creara un objeto nuevo, todos los efectos que dependen de `user`
 * (canales Realtime del chat, inbox, Eventos, seguimiento de ubicación del mapa) se
 * desmontarían y volverían a montarse, perdiendo eventos en el hueco.
 */
export function reuseUserIfUnchanged(previous: SocialUser | null, next: SocialUser | null): SocialUser | null {
  if (!next) return null;
  if (
    previous &&
    previous.id === next.id &&
    previous.email === next.email &&
    previous.name === next.name &&
    previous.loginMethod === next.loginMethod
  ) {
    return previous;
  }
  return next;
}
