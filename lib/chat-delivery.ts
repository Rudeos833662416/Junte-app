import { useEffect } from "react";
import { AppState } from "react-native";
import { createRealtimeTopic } from "@/lib/realtime-manager";
import { supabase } from "@/lib/supabase";

/** Marca como recibidos los mensajes que ya llegaron a este dispositivo (sin marcarlos como leídos). */
export async function markAllDelivered(userId: string) {
  const { error } = await supabase
    .from("direct_messages")
    .update({ delivered_at: new Date().toISOString() })
    .eq("recipient_id", userId)
    .is("delivered_at", null);
  if (error) console.warn("Could not mark messages as delivered:", error.message);
}

/** Se monta una vez para toda la app: el recibo no depende de abrir la conversación. */
export function useChatDeliveryReceipts(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void markAllDelivered(userId), 300);
    };
    const channel = supabase
      .channel(createRealtimeTopic(`chat-delivery-${userId}`))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${userId}` }, schedule)
      .subscribe((status) => {
        // También recupera lo que llegó mientras no había conexión.
        if (status === "SUBSCRIBED") schedule();
      });
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") schedule();
    });
    return () => {
      if (timer) clearTimeout(timer);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [userId]);
}
