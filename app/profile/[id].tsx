import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { SecureMediaViewer } from "@/components/secure-media-viewer";
import { ThoughtBubble } from "@/components/thought-bubble";
import { ScreenContainer } from "@/components/screen-container";
import { useColors } from "@/hooks/use-colors";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { Image as ExpoImage } from "expo-image";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";

type PublicProfile = {
  id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  bio: string | null;
};

type Friendship = { id: number; user_id: string; friend_id: string; status: string };

function displayName(profile: PublicProfile) {
  return profile.name?.trim() || profile.email?.split("@")[0]?.trim() || "Usuario de Junta2";
}

export default function PublicProfileScreen() {
  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const userId = user?.id;
  const { id } = useLocalSearchParams<{ id: string }>();
  const profileId = typeof id === "string" ? id : Array.isArray(id) ? id[0] : undefined;
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [friendship, setFriendship] = useState<Friendship | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [requestMessage, setRequestMessage] = useState("");
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const hasLoadedProfileOnce = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!profileId) return;
    try {
      if (!hasLoadedProfileOnce.current) setIsLoading(true);
      const { data: visibleProfiles, error } = await supabase.rpc("get_visible_profiles", { p_ids: [profileId] });
      if (error) throw error;
      const row = ((visibleProfiles ?? []) as (PublicProfile & { bio?: string | null })[])[0] ?? null;
      setProfile(row ? { ...row, bio: row.bio ?? null } : null);

      if (userId && userId !== profileId) {
          const { data: friendshipRows } = await supabase
            .from("friendships")
          .select("id, user_id, friend_id, status")
          .or(`and(user_id.eq.${userId},friend_id.eq.${profileId}),and(user_id.eq.${profileId},friend_id.eq.${userId})`)
          .limit(1);
        setFriendship((friendshipRows?.[0] as Friendship | undefined) ?? null);
      }
    } catch (error) {
      Alert.alert("No se pudo abrir el perfil", error instanceof Error ? error.message : "Inténtalo de nuevo.");
    } finally {
      hasLoadedProfileOnce.current = true;
      setIsLoading(false);
    }
  }, [profileId, userId]);

  const handleRefresh = useCallback(async () => { setIsRefreshing(true); try { await loadProfile(); } finally { setIsRefreshing(false); } }, [loadProfile]);

  useFocusEffect(
    useCallback(() => {
      void loadProfile();
      return undefined;
    }, [loadProfile]),
  );

  useEffect(() => {
    if (!userId || !profileId || userId === profileId) return;
    const channel = supabase.channel(`profile-${userId}-${profileId}`);
    channel.on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `id=eq.${profileId}` }, () =>
      void loadProfile(),
    );
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "friendships", filter: `user_id=eq.${userId}` },
      (payload) => {
        const row = (payload.new ?? payload.old) as { friend_id?: string; user_id?: string } | undefined;
        if (row?.friend_id === profileId || row?.user_id === profileId) void loadProfile();
      },
    );
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "friendships", filter: `friend_id=eq.${userId}` },
      (payload) => {
        const row = (payload.new ?? payload.old) as { friend_id?: string; user_id?: string } | undefined;
        if (row?.friend_id === profileId || row?.user_id === profileId) void loadProfile();
      },
    );
    void channel.subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [profileId, userId, loadProfile]);

  const sendFriendRequest = async () => {
    if (!userId || !profile || userId === profile.id || isSending) return;
    try {
      setIsSending(true);
      const { data, error } = await supabase
        .from("friendships")
        .insert({
          user_id: userId,
          friend_id: profile.id,
          status: "pending",
          request_message: requestMessage.trim() || null,
        })
        .select("id, user_id, friend_id, status")
        .single();
      if (error) throw error;
      setFriendship(data as Friendship);
      Alert.alert("Solicitud enviada", `Tu solicitud para conectar con ${displayName(profile)} quedó pendiente.`);
    } catch (error) {
      Alert.alert(
        "No se pudo enviar",
        error instanceof Error ? error.message : "Es posible que ya exista una solicitud.",
      );
    } finally {
      setIsSending(false);
    }
  };

  const removeFriend = () => {
    if (!friendship || !user) return;
    Alert.alert("Eliminar amigo", `¿Quieres eliminar a ${displayName(profile!)} de tus amigos?`, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase.from("friendships").delete().eq("id", friendship.id);
          if (error) return Alert.alert("No se pudo eliminar", error.message);
          setFriendship(null);
          Alert.alert("Amistad eliminada", "Ya no aparecerán como amigos.");
        },
      },
    ]);
  };

  const blockUser = () => {
    if (!friendship || !user) return;
    Alert.alert("Bloquear usuario", `¿Quieres bloquear a ${displayName(profile!)}? No podrá enviarte nuevas solicitudes.`, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Bloquear",
        style: "destructive",
        onPress: async () => {
          const { data, error } = await supabase.rpc("set_friendship_status", {
            p_friendship_id: friendship.id,
            p_status: "blocked",
          });
          if (error) {
            const friendshipChanged = error.code === "42501" || error.message.includes("friendship_not_found_or_forbidden");
            if (friendshipChanged) {
              setFriendship(null);
              void loadProfile();
              return Alert.alert("La amistad cambió", "La amistad ya no está disponible. Actualizamos el perfil; si quieres, puedes enviar una nueva solicitud.");
            }
            return Alert.alert("No se pudo bloquear", "No pudimos completar esta acción. Inténtalo de nuevo.");
          }
          const saved = data as { id: number; user_id: string; friend_id: string; status: string } | null;
          if (!saved || saved.status !== "blocked") {
            return Alert.alert("No se pudo confirmar", "Supabase no confirmó el bloqueo. Inténtalo de nuevo.");
          }
          setFriendship(saved);
          Alert.alert("Usuario bloqueado", "No podrá enviarte nuevas solicitudes.");
        },
      },
    ]);
  };

  const unblockUser = () => {
    if (!friendship || !user) return;
    Alert.alert("Desbloquear usuario", `¿Quieres desbloquear a ${displayName(profile!)}?`, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Desbloquear",
        onPress: async () => {
          const { error } = await supabase
            .from("friendships")
            .delete()
            .eq("id", friendship.id)
            .eq("status", "blocked")
            .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
          if (error) return Alert.alert("No se pudo desbloquear", error.message);
          setFriendship(null);
          Alert.alert("Usuario desbloqueado", "Ahora puedes enviar una nueva solicitud si lo deseas.");
        },
      },
    ]);
  };


  const openChat = () => {
    if (!profile) return;
    router.push({
      pathname: "/chat/[id]",
      params: { id: profile.id, name: displayName(profile), avatarUrl: profile.avatar_url ?? "" },
    });
  };

  const respondToIncoming = async (status: "accepted" | "rejected") => {
    if (!userId || !friendship || friendship.friend_id !== userId || friendship.status !== "pending") return;
    try {
      if (status === "rejected") {
        const { error } = await supabase
          .from("friendships")
          .delete()
          .eq("id", friendship.id)
          .eq("friend_id", userId)
          .eq("status", "pending");
        if (error) throw error;
        setFriendship(null);
        Alert.alert("Solicitud rechazada", "La solicitud se eliminó.");
      } else {
        const { data, error } = await supabase
          .from("friendships")
          .update({ status: "accepted" })
          .eq("id", friendship.id)
          .eq("friend_id", userId)
          .eq("status", "pending")
          .select("id, user_id, friend_id, status")
          .single();
        if (error) throw error;
        setFriendship(data as Friendship);
        Alert.alert("Solicitud aceptada", `Ahora eres amigo de ${profile ? displayName(profile) : "este usuario"}.`);
      }
    } catch (error) {
      Alert.alert("No se pudo responder", error instanceof Error ? error.message : "Inténtalo de nuevo.");
    }
  };

  const cancelOutgoingRequest = () => {
    if (!friendship || !userId || !profile) return;
    Alert.alert("Cancelar solicitud", `¿Quieres cancelar la solicitud a ${displayName(profile)}?`, [
      { text: "No", style: "cancel" },
      {
        text: "Cancelar solicitud",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase
            .from("friendships")
            .delete()
            .eq("id", friendship.id)
            .eq("user_id", userId)
            .eq("status", "pending");
          if (error) return Alert.alert("No se pudo cancelar", error.message);
          setFriendship(null);
        },
      },
    ]);
  };

  if (isLoading) {
    return (
      <ScreenContainer className="items-center justify-center p-6">
        <ActivityIndicator color={colors.primary} />
        <Text className="mt-3 text-sm text-muted">Cargando perfil…</Text>
      </ScreenContainer>
    );
  }

  if (!profile) {
    return (
      <ScreenContainer className="items-center justify-center p-6">
        <Text className="text-xl font-bold text-foreground">Perfil no disponible</Text>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => ({
            marginTop: 18,
            padding: 14,
            borderRadius: 14,
            backgroundColor: colors.primary,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text className="font-bold text-background">Volver</Text>
        </Pressable>
      </ScreenContainer>
    );
  }

  const name = displayName(profile);
  const isSelf = userId === profile.id;
  const isAccepted = friendship?.status === "accepted";
  const isPending = friendship?.status === "pending";
  const isBlocked = friendship?.status === "blocked";
  const isIncomingPending = Boolean(isPending && friendship && userId && friendship.friend_id === userId);
  const isOutgoingPending = Boolean(isPending && friendship && userId && friendship.user_id === userId);

  return (
    <ScreenContainer className="p-5" keyboardAware>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 36 }} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} tintColor={colors.primary} colors={[colors.primary]} />} >
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Volver al perfil anterior"
          style={({ pressed }) => ({ alignSelf: "flex-start", paddingVertical: 8, opacity: pressed ? 0.55 : 1 })}
        >
          <Text className="font-semibold" style={{ color: colors.primary }}>
            ‹ Volver
          </Text>
        </Pressable>
        <View
          className="mt-2 overflow-hidden rounded-3xl border"
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
        >
          {profile.cover_url ? (
            <Pressable
              onPress={() => {
                if (isSelf) {
                  router.replace("/(tabs)/profile");
                  return;
                }
                setViewerUri(profile.cover_url);
              }}
            >
              <ExpoImage
                source={{ uri: profile.cover_url }}
                style={{ width: "100%", height: 160 }}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            </Pressable>
          ) : (
            <View className="h-40" style={{ backgroundColor: `${colors.primary}20` }} />
          )}
          <View className="items-center px-5 pb-6">
            <Pressable
              onPress={() => {
                if (isSelf) {
                  router.replace("/(tabs)/profile");
                  return;
                }
                if (profile.avatar_url) setViewerUri(profile.avatar_url);
              }}
              style={{ marginTop: -44 }}
            >
              <View
                className="h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4"
                style={{ borderColor: colors.surface, backgroundColor: colors.primary }}
              >
                {profile.avatar_url ? (
                  <ExpoImage
                    source={avatarSource(profile.avatar_url)}
                    style={{ width: "100%", height: "100%" }}
                    contentFit="cover"
                    cachePolicy={AVATAR_CACHE_POLICY}
                  />
                ) : (
                  <Text className="text-3xl font-bold" style={{ color: colors.background }}>
                    {name[0]?.toUpperCase() ?? "?"}
                  </Text>
                )}
              </View>
            </Pressable>
            <Text className="mt-3 text-2xl font-bold text-foreground">{name}</Text>
            <Text className="mt-1 text-sm text-muted">Perfil de Junta2</Text>
            {profile.bio ? (
              <View style={{ marginTop: 12, width: "100%", alignItems: "center", paddingHorizontal: 8 }}>
                <ThoughtBubble text={profile.bio} editable={false} floating={false} />
              </View>
            ) : null}
            {!isSelf ? (
              <>
                {!isAccepted && !isPending && !isBlocked ? (
                  <TextInput
                    value={requestMessage}
                    onChangeText={setRequestMessage}
                    placeholder="Escribe un saludo (opcional)"
                    placeholderTextColor={colors.muted}
                    maxLength={140}
                    className="mt-4 w-full rounded-xl border bg-background px-3 py-3 text-center text-foreground"
                    style={{ borderColor: colors.border }}
                  />
                ) : null}
                {!isAccepted && !isPending && !isBlocked ? (
                  <Pressable
                    disabled={isSending}
                    onPress={() => void sendFriendRequest()}
                    style={({ pressed }) => ({
                      marginTop: 18,
                      minHeight: 48,
                      minWidth: 220,
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: 15,
                      backgroundColor: colors.primary,
                      opacity: isSending ? 0.55 : pressed ? 0.82 : 1,
                    })}
                  >
                    <Text className="font-bold" style={{ color: colors.background }}>
                      {isSending ? "Enviando…" : "Enviar solicitud"}
                    </Text>
                  </Pressable>
                ) : null}
                {isIncomingPending ? (
                  <View style={{ width: "100%", marginTop: 18, gap: 10 }}>
                    <Text className="text-center text-sm text-muted">Te envió una solicitud de amistad</Text>
                    <Pressable
                      onPress={() => void respondToIncoming("accepted")}
                      style={({ pressed }) => ({ minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 15, backgroundColor: colors.primary, opacity: pressed ? 0.82 : 1 })}
                    >
                      <Text className="font-bold" style={{ color: colors.background }}>Aceptar solicitud</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void respondToIncoming("rejected")}
                      style={({ pressed }) => ({ minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: colors.border, opacity: pressed ? 0.7 : 1 })}
                    >
                      <Text style={{ color: colors.foreground, fontWeight: "700" }}>Rechazar</Text>
                    </Pressable>
                  </View>
                ) : null}
                {isOutgoingPending ? (
                  <View style={{ width: "100%", marginTop: 18, gap: 10, alignItems: "center" }}>
                    <View style={{ minHeight: 48, minWidth: 220, alignItems: "center", justifyContent: "center", borderRadius: 15, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
                      <Text className="font-bold" style={{ color: colors.foreground }}>Solicitud pendiente</Text>
                    </View>
                    <Pressable onPress={cancelOutgoingRequest} style={({ pressed }) => ({ minHeight: 44, opacity: pressed ? 0.7 : 1 })}>
                      <Text style={{ color: colors.muted, fontWeight: "600" }}>Cancelar solicitud</Text>
                    </Pressable>
                  </View>
                ) : null}
                {isAccepted ? (
                  <View style={{ width: "100%", marginTop: 18, gap: 10 }}>
                    <Pressable
                      onPress={openChat}
                      accessibilityRole="button"
                      accessibilityLabel={`Enviar mensaje a ${name}`}
                      style={({ pressed }) => ({ minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 15, backgroundColor: colors.primary, opacity: pressed ? 0.82 : 1 })}
                    >
                      <Text className="font-bold" style={{ color: colors.background }}>Enviar mensaje</Text>
                    </Pressable>
                    <Pressable
                      onPress={removeFriend}
                      style={({ pressed }) => ({ minHeight: 46, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}
                    >
                      <Text style={{ color: colors.foreground, fontWeight: "700" }}>Eliminar amigo</Text>
                    </Pressable>
                    <Pressable
                      onPress={blockUser}
                      style={({ pressed }) => ({ minHeight: 46, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#ef4444", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}
                    >
                      <Text style={{ color: "#ef4444", fontWeight: "700" }}>Bloquear</Text>
                    </Pressable>
                  </View>
                ) : isBlocked ? (
                  <Pressable
                    onPress={unblockUser}
                    style={({ pressed }) => ({
                      marginTop: 18,
                      minHeight: 48,
                      minWidth: 220,
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: 15,
                      borderWidth: 1,
                      borderColor: colors.primary,
                      backgroundColor: `${colors.primary}14`,
                      opacity: pressed ? 0.75 : 1,
                    })}
                  >
                    <Text className="font-bold" style={{ color: colors.primary }}>
                      Desbloquear
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </View>
        </View>
        <View
          className="mt-5 rounded-2xl border p-4"
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
        >
          <View className="flex-row items-center gap-3">
            <IconSymbol name="person.fill" size={20} color={colors.primary} />
            <Text className="flex-1 text-sm leading-5 text-muted">
              Conecta cara a cara escaneando un código QR. Solo tú decides cuándo aceptar solicitudes.
            </Text>
          </View>
        </View>
      </ScrollView>
      <SecureMediaViewer uri={viewerUri} onClose={() => setViewerUri(null)} secure />
    </ScreenContainer>
  );
}
