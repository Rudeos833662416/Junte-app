import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { supabase } from "@/lib/supabase";
import { getCachedInbox, getDraft, hydrateChatStore, setCachedInbox, type CachedConversation } from "@/lib/chat-store";
import { createRealtimeDeduper, createRealtimeManager } from "@/lib/realtime-manager";
import { upsertInboxConversation, type InboxMessage } from "@/lib/chat-inbox";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";

type Conversation = CachedConversation;

type InboxRpcRow = {
  other_id: string;
  other_name: string | null;
  other_avatar_url: string | null;
  last_body: string;
  last_created_at: string;
  unread_count: number;
};

export default function MessagesInboxScreen({ embedded = false }: { embedded?: boolean }) {
  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const [items, setItems] = useState<Conversation[]>(() => getCachedInbox());
  const [loading, setLoading] = useState(() => getCachedInbox().length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    if (getCachedInbox().length === 0) setLoading(true);
    setLoadError(null);
    try {
      const { data, error } = await supabase.rpc("get_inbox", { p_limit: 20 });
      if (error) throw error;

      const list = ((data ?? []) as InboxRpcRow[]).map((row) => ({
        otherId: row.other_id,
        name: row.other_name?.trim() || "Chat",
        avatarUrl: row.other_avatar_url || null,
        lastBody: row.last_body,
        lastAt: row.last_created_at,
        unread: row.unread_count,
      } satisfies Conversation));
      setCachedInbox(list);
      setItems(list);
    } catch (err) {
      console.warn("Inbox load failed:", err);
      setLoadError("No se pudo actualizar tus mensajes. Conservamos las conversaciones anteriores; inténtalo de nuevo.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        if (user?.id) await hydrateChatStore(user.id);
        if (!cancelled) {
          setItems(getCachedInbox());
          await load();
        }
      })();
      return () => { cancelled = true; };
    }, [load, user?.id]),
  );

  useEffect(() => {
    if (!user) return;
    const manager = createRealtimeManager(`messages-inbox:${user.id}`);
    const handleMessage = createRealtimeDeduper<InboxMessage>((message) => {
      void (async () => {
        const current = getCachedInbox();
        const otherId = message.sender_id === user.id ? message.recipient_id : message.sender_id;
        const existing = current.find((item) => item.otherId === otherId);
        let profile: { name?: string | null; avatarUrl?: string | null } | undefined;
        if (!existing) {
          const { data } = await supabase.from("public_profiles").select("name, avatar_url").eq("id", otherId).maybeSingle();
          profile = { name: data?.name, avatarUrl: data?.avatar_url };
        }
        const next = upsertInboxConversation(current, message, user.id, profile);
        setCachedInbox(next);
        setItems(next);
      })();
    }, (message) => `message:${message.id}`);
    const onPayload = (payload: { new?: Record<string, unknown> }) => {
      const row = payload.new as InboxMessage | undefined;
      if (row?.id) handleMessage(row);
    };

    manager.onPostgresChanges({ event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${user.id}` }, onPayload);
    manager.onPostgresChanges({ event: "INSERT", schema: "public", table: "direct_messages", filter: `sender_id=eq.${user.id}` }, onPayload);
    void manager.subscribe();
    return () => { void manager.unsubscribe(); };
  }, [user]);

  const empty = useMemo(
    () => (
      <View className="flex-1 items-center justify-center py-20">
        <Text className="text-base font-semibold text-foreground">Sin mensajes todavía</Text>
        <Text className="mt-2 text-center text-sm text-muted">
          Escribe a un amigo desde su perfil para empezar una conversación.
        </Text>
      </View>
    ),
    [],
  );

  return (
    <ScreenContainer className={embedded ? "flex-1" : "p-5"}>
      {!embedded ? <View className="mb-4 flex-row items-center gap-3">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Volver">
          <Text className="text-2xl" style={{ color: colors.primary }}>
            ‹
          </Text>
        </Pressable>
        <Text className="text-2xl font-bold text-foreground">Mensajes</Text>
      </View> : null}

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <>
        {loadError ? <View className="mb-3 rounded-xl border p-3" style={{ borderColor: `${colors.error}66`, backgroundColor: `${colors.error}12` }}><Text className="text-sm text-foreground">{loadError}</Text><Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel="Reintentar actualizar mensajes" style={{ minHeight: 44, justifyContent: "center" }}><Text className="font-bold" style={{ color: colors.primary }}>Reintentar</Text></Pressable></View> : null}
        <FlatList
          data={items}
          keyExtractor={(item) => item.otherId}
          ListEmptyComponent={empty}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
          renderItem={({ item }) => {
            const draft = getDraft(item.otherId);
            return <Pressable
              onPress={() => router.push({
                pathname: "/chat/[id]",
                params: { id: item.otherId, name: item.name, avatarUrl: item.avatarUrl ?? "" },
              })}
              style={({ pressed }) => ({
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                paddingHorizontal: 14,
                paddingVertical: 12,
                marginBottom: 10,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <View className="flex-row items-center gap-3">
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                  }}
                >
                  {item.avatarUrl ? (
                    <Image
                      source={avatarSource(item.avatarUrl)}
                      style={{ width: 44, height: 44 }}
                      contentFit="cover"
                      cachePolicy={AVATAR_CACHE_POLICY}
                      transition={0}
                      recyclingKey={item.otherId}
                    />
                  ) : (
                    <Text className="text-sm font-bold text-foreground">
                      {(item.name || "?").slice(0, 1).toUpperCase()}
                    </Text>
                  )}
                </View>
                <View className="flex-1">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-bold text-foreground">{item.name}</Text>
                <Text className="text-xs text-muted">
                  {new Date(item.lastAt).toLocaleString([], {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </Text>
              </View>
              <View className="mt-1 flex-row items-center justify-between gap-2">
                <Text className="flex-1 text-sm" style={{ color: draft ? colors.primary : colors.muted }} numberOfLines={1}>
                  {draft ? `Borrador: ${draft}` : item.lastBody}
                </Text>
                {item.unread > 0 ? (
                  <View
                    style={{
                      minWidth: 22,
                      height: 22,
                      borderRadius: 11,
                      backgroundColor: colors.primary,
                      alignItems: "center",
                      justifyContent: "center",
                      paddingHorizontal: 6,
                    }}
                  >
                    <Text style={{ color: colors.background, fontSize: 11, fontWeight: "700" }}>
                      {item.unread > 99 ? "99+" : item.unread}
                    </Text>
                  </View>
                ) : null}
              </View>
                </View>
              </View>
            </Pressable>;
          }}
          />
        </>
      )}
    </ScreenContainer>
  );
}
