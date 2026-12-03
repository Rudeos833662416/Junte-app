import { createMapProfileAvatarLoader } from "@/lib/map-profile-avatar";
import { supabase } from "@/lib/supabase";

/**
 * Cliente real del avatar del mapa. No cambia ninguna regla de visibilidad:
 * - "Tú": tu propia fila de profiles (la política RLS ya lo permite).
 * - Otros: get_visible_profiles (misma función que usa el resto de la app), de modo que un
 *   perfil privado de alguien que no es tu amigo sigue sin exponer su foto.
 */
export const mapProfileAvatarLoader = createMapProfileAvatarLoader({
  fetchSelf: async (userId) => {
    const { data } = await supabase.from("profiles").select("avatar_url").eq("id", userId).maybeSingle();
    return data?.avatar_url ?? null;
  },
  fetchOther: async (userId) => {
    const { data } = await supabase.rpc("get_visible_profiles", { p_ids: [userId] });
    return data?.[0]?.avatar_url ?? null;
  },
});
