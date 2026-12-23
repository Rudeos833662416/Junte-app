import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { supabase } from "@/lib/supabase";
import { useAppRefresh } from "@/lib/app-refresh";
import { subscribeNetworkState } from "@/lib/network-state";
import {
  getCachedInbox,
  getDraft,
  hydrateChatStore,
  hydrateConversation,
  messagePreviewText,
  setCachedInbox,
  subscribeInbox,
  type CachedConversation,
} from "@/lib/chat-store";
import { createRealtimeDeduper, createRealtimeManager } from "@/lib/realtime-manager";
import {
  applyInboxMessageStatusUpdate,
  statusFromMessage,
  upsertInboxConversation,
  type InboxMessage,
} from "@/lib/chat-inbox";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";

type Conversation = CachedConversation;

type InboxRpcRow = {
  other_id: string;
  other_name: string | null;
  other_avatar_url: string | null;
  last_message_id?: string | null;
  last_body: string;
  last_kind?: string | null;
  last_created_at: string;
  last_sender_id?: string | null;
  last_read_at?: string | null;
  last_delivered_at?: string | null;
  last_deleted_at?: string | null;
  unread_count: number;
};

function lastStatusFromRpc(row: InboxRpcRow, userId: string) {
  const fromMe = Boolean(row.last_sender_id && row.last_sender_id === userId);
  return statusFromMessage(
    { read_at: row.last_read_at ?? null, delivered_at: row.last_delivered_at ?? null },
    fromMe,
  );
}

function sortByLastAtDesc(list: Conversation[]): Conversation[] {
  return [...list].sort(
    (a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime(),
  );
}

export default function MessagesInboxScreen({ embedded = false, asTab = false }: { embedded?: boolean; asTab?: boolean }) {
  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const userId = user?.id;
  const { revision } = useAppRefresh();

  const [items, setItems] = useState<Conversation[]>(() => sortByLastAtDesc(getCachedInbox()));
  const [loading, setLoading] = useState(() => getCachedInbox().length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (isPullToRefresh = false) => {
      if (!userId) return;
      const hasLocal = getCachedInbox().length > 0;
      if (isPullToRefresh) {
        setRefreshing(true);
      } else if (!hasLocal) {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const { data, error } = await supabase.rpc("get_inbox", { p_limit: 20 });
        if (error) throw error;

        const incoming = ((data ?? []) as InboxRpcRow[]).map((row) => {
          const fromMe = Boolean(row.last_sender_id && row.last_sender_id === userId);
          return {
            otherId: row.other_id,
            name: row.other_name?.trim() || "Chat",
            avatarUrl: row.other_avatar_url || null,
            lastBody: messagePreviewText({ body: row.last_body, kind: row.last_kind, deleted_at: row.last_deleted_at }),
            lastAt: row.last_created_at,
            unread: row.unread_count,
            lastMessageId: row.last_message_id ?? null,
            lastFromMe: fromMe,
            lastStatus: lastStatusFromRpc(row, userId),
          } satisfies Conversation;
        });

        // Merge conservando mensajes locales más recientes si llegaron por Realtime
        const current = getCachedInbox();
        const mergedMap = new Map<string, Conversation>();
        for (const conv of current) {
          mergedMap.set(conv.otherId, conv);
        }
        for (const conv of incoming) {
          const existing = mergedMap.get(conv.otherId);
          if (!existing) {
            mergedMap.set(conv.otherId, conv);
            continue;
          }
          const existingTime = new Date(existing.lastAt).getTime();
          const incomingTime = new Date(conv.lastAt).getTime();
          let next: Conversation;
          if (existingTime > incomingTime) {
            next = {
              ...conv,
              lastBody: existing.lastBody,
              lastAt: existing.lastAt,
              lastMessageId: existing.lastMessageId ?? conv.lastMessageId,
              lastFromMe: existing.lastFromMe ?? conv.lastFromMe,
              lastStatus: existing.lastStatus ?? conv.lastStatus,
            };
          } else if (
            existing.lastMessageId &&
            conv.lastMessageId &&
            existing.lastMessageId === conv.lastMessageId
          ) {
            next = {
              ...conv,
              lastStatus: conv.lastStatus ?? existing.lastStatus,
              lastFromMe: conv.lastFromMe ?? existing.lastFromMe,
            };
          } else {
            next = conv;
          }
          if (existing.unread === 0 && next.unread > 0 && existingTime >= incomingTime) {
            next = { ...next, unread: 0 };
          }
          mergedMap.set(conv.otherId, next);
        }

        const next = sortByLastAtDesc(Array.from(mergedMap.values()));
        setCachedInbox(next);
        setItems(next);
      } catch (err) {
        console.warn("Inbox load failed:", err);
        const cached = sortByLastAtDesc(getCachedInbox());
        if (cached.length > 0) {
          setItems(cached);
          setLoadError(
            "No se pudo actualizar tus mensajes. Conservamos tus conversaciones guardadas.",
          );
        } else {
          setLoadError(
            "No se pudo actualizar tus mensajes. Revisa la conexión e inténtalo de nuevo.",
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [userId],
  );

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let cancelled = false;
      void (async () => {
        await hydrateChatStore(userId);
        if (cancelled) return;
        const cached = sortByLastAtDesc(getCachedInbox());
        setItems(cached);
        if (cached.length > 0) setLoading(false);
        // Conversaciones recientes en memoria: al tocarlas se abren ya pintadas.
        for (const item of cached.slice(0, 12)) void hydrateConversation(userId, item.otherId);
        await load(false);
      })();
      return () => {
        cancelled = true;
      };
    }, [load, userId]),
  );

  // Reactivo a mark-as-read / drafts desde el chat u otras pantallas.
  useEffect(() => {
    return subscribeInbox((next) => {
      setItems(sortByLastAtDesc(next));
      if (next.length > 0) setLoading(false);
    });
  }, []);

  // Al recuperar red, sincronizar bandeja sin borrar la caché.
  useEffect(() => {
    if (!userId) return;
    let wasOffline = false;
    return subscribeNetworkState((state) => {
      if (state === "offline") {
        wasOffline = true;
        return;
      }
      if (state === "online" && wasOffline) {
        wasOffline = false;
        void load(false);
      }
    });
  }, [load, userId]);

  // Sync global (AppRefresh): primer plano o offline→online.
  useEffect(() => {
    if (!userId || revision === 0) return;
    void load(false);
  }, [load, revision, userId]);


  useEffect(() => {
    if (!userId) return;
    let active = true;
    const manager = createRealtimeManager(`messages-inbox:${userId}`);

    const handleMessage = createRealtimeDeduper<InboxMessage>(
      (message) => {
        void (async () => {
          const current = getCachedInbox();
          const otherId = message.sender_id === userId ? message.recipient_id : message.sender_id;
          const existing = current.find((item) => item.otherId === otherId);

          let profile: { name?: string | null; avatarUrl?: string | null } | undefined;
          if (!existing) {
            const { data } = await supabase
              .from("public_profiles")
              .select("name, avatar_url")
              .eq("id", otherId)
              .maybeSingle();
            if (!active) return;
            profile = { name: data?.name, avatarUrl: data?.avatar_url };
          }

          if (!active) return;
          const upserted = upsertInboxConversation(current, message, userId, profile);
          const next = sortByLastAtDesc(upserted);
          setCachedInbox(next);
          // setItems via subscribeInbox
        })();
      },
      (message) => `message:${message.id}`,
    );

    const onPayload = (payload: { new?: Record<string, unknown> }) => {
      const row = payload.new as InboxMessage | undefined;
      if (row?.id) handleMessage(row);
    };

    const onUpdatePayload = (payload: { new?: Record<string, unknown> }) => {
      const row = payload.new as InboxMessage | undefined;
      if (!row?.id || !active) return;
      const current = getCachedInbox();
      const next = applyInboxMessageStatusUpdate(current, row, userId);
      setCachedInbox(next);
    };

    manager.onPostgresChanges(
      {
        event: "INSERT",
        schema: "public",
        table: "direct_messages",
        filter: `recipient_id=eq.${userId}`,
      },
      onPayload,
    );
    manager.onPostgresChanges(
      {
        event: "INSERT",
        schema: "public",
        table: "direct_messages",
        filter: `sender_id=eq.${userId}`,
      },
      onPayload,
    );
    manager.onPostgresChanges(
      {
        event: "UPDATE",
        schema: "public",
        table: "direct_messages",
        filter: `recipient_id=eq.${userId}`,
      },
      onUpdatePayload,
    );
    manager.onPostgresChanges(
      {
        event: "UPDATE",
        schema: "public",
        table: "direct_messages",
        filter: `sender_id=eq.${userId}`,
      },
      onUpdatePayload,
    );

    void manager.subscribe();
    return () => {
      active = false;
      void manager.unsubscribe();
    };
  }, [userId]);

  const handleOpenConversation = useCallback((item: Conversation) => {
    if (userId) void hydrateConversation(userId, item.otherId);
    const updated = getCachedInbox().map((conv) =>
      conv.otherId === item.otherId ? { ...conv, unread: 0 } : conv,
    );
    setCachedInbox(updated);
    setItems(updated);

    router.push({
      pathname: "/chat/[id]",
      params: { id: item.otherId, name: item.name, avatarUrl: item.avatarUrl ?? "" },
    });
  }, [userId]);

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
      {!embedded ? (
        <View className="mb-4 flex-row items-center gap-3">
          {!asTab ? (
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Volver"
              style={{ minWidth: 44, minHeight: 44, justifyContent: "center" }}
            >
              <Text className="text-2xl" style={{ color: colors.primary }}>
                ‹
              </Text>
            </Pressable>
          ) : null}
          <Text className="text-2xl font-bold text-foreground">Mensajes</Text>
        </View>
      ) : null}

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <>
          {loadError ? (
            <View
              className="mb-3 rounded-xl border p-3"
              style={{
                borderColor: `${colors.error}66`,
                backgroundColor: `${colors.error}12`,
              }}
            >
              <Text className="text-sm text-foreground">{loadError}</Text>
              <Pressable
                onPress={() => void load(false)}
                accessibilityRole="button"
                accessibilityLabel="Reintentar actualizar mensajes"
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Text className="font-bold" style={{ color: colors.primary }}>
                  Reintentar
                </Text>
              </Pressable>
            </View>
          ) : null}

          <FlatList
            data={items}
            keyExtractor={(item) => item.otherId}
            ListEmptyComponent={empty}
            contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void load(true)}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
            renderItem={({ item }) => {
              const draft = getDraft(item.otherId);
              const previewText = draft ? `Borrador: ${draft}` : item.lastBody;
              const formattedDate = new Date(item.lastAt).toLocaleString([], {
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              });

              return (
                <Pressable
                  onPress={() => handleOpenConversation(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Conversación con ${item.name}. ${previewText}. ${
                    item.unread > 0 ? `${item.unread} no leídos.` : ""
                  }`}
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
                        <Text className="text-xs text-muted">{formattedDate}</Text>
                      </View>

                      <View className="mt-1 flex-row items-center justify-between gap-2">
                        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 4 }}>
                          {!draft && item.lastFromMe && item.lastStatus ? (
                            item.lastStatus === "failed" ? (
                              <MaterialIcons name="error-outline" size={14} color={colors.error} />
                            ) : item.lastStatus === "sending" ? (
                              <MaterialIcons name="schedule" size={14} color={colors.muted} />
                            ) : item.lastStatus === "sent" ? (
                              <MaterialIcons name="done" size={14} color={colors.muted} />
                            ) : (
                              <MaterialIcons
                                name="done-all"
                                size={14}
                                color={item.lastStatus === "read" ? "#38BDF8" : colors.muted}
                              />
                            )
                          ) : null}
                          <Text
                            className="flex-1 text-sm"
                            style={{ color: draft ? colors.primary : colors.muted }}
                            numberOfLines={1}
                          >
                            {previewText}
                          </Text>
                        </View>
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
                            <Text
                              style={{
                                color: colors.background,
                                fontSize: 11,
                                fontWeight: "700",
                              }}
                            >
                              {item.unread > 99 ? "99+" : item.unread}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </View>
                </Pressable>
              );
            }}
          />
        </>
      )}
    </ScreenContainer>
  );
}
