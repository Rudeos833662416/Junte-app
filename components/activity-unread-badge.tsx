import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useAuth } from "@/hooks/use-auth";
import { useAppRefresh } from "@/lib/app-refresh";
import { supabase } from "@/lib/supabase";

/** Punto de actividades no leídas (campana). Los mensajes no cuentan: se leen en Chat. */
export function ActivityUnreadBadge() {
  const { user } = useAuth({ autoFetch: true });
  const { revision } = useAppRefresh();
  const [hasUnread, setHasUnread] = useState(false);

  const checkUnread = useCallback(async (userId: string, disposedRef: { current: boolean }) => {
    const { count } = await supabase
      .from("activities")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .neq("type", "direct_message")
      .is("read_at", null);
    if (!disposedRef.current) setHasUnread((count ?? 0) > 0);
  }, []);

  useEffect(() => {
    const userId = user?.id;
    if (!userId) return;

    const disposed = { current: false };
    void checkUnread(userId, disposed);

    const channel = supabase.channel(`badge-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "activities", filter: `recipient_id=eq.${userId}` },
      () => void checkUnread(userId, disposed),
    );
    void channel.subscribe();

    return () => {
      disposed.current = true;
      void supabase.removeChannel(channel);
    };
  }, [checkUnread, user?.id]);

  useEffect(() => {
    if (user?.id) void checkUnread(user.id, { current: false });
  }, [checkUnread, revision, user?.id]);

  if (!hasUnread) return null;
  return (
    <View className="absolute -top-1 -right-2 h-3.5 w-3.5 rounded-full border-2 border-background bg-error" />
  );
}
