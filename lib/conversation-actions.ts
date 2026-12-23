import { removeCachedConversation } from "@/lib/chat-store";
import { dismissChatNotificationsForPeer } from "@/lib/push-notifications";
import { supabase } from "@/lib/supabase";

/**
 * Elimina la conversación completa solo para este usuario. Desaparece al momento y se restaura si
 * el servidor no lo confirma, así no vuelve a aparecer al refrescar ni en otro dispositivo.
 */
export async function deleteConversation(otherId: string) {
  const restore = removeCachedConversation(otherId);
  void dismissChatNotificationsForPeer(otherId);
  const { error } = await supabase.rpc("hide_conversation", { p_other: otherId });
  if (error) {
    restore();
    throw error;
  }
}
