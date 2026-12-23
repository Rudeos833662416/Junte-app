import { ScreenContainer } from "@/components/screen-container";
import { DrinkCircle } from "@/components/drink-circle";
import { SideMenu } from "@/components/side-menu";
import StoriesScreen from "@/app/(tabs)/stories";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityUnreadBadge } from "@/components/activity-unread-badge";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useThemeContext } from "@/lib/theme-provider";
import { useAppRefresh } from "@/lib/app-refresh";
import { supabase } from "@/lib/supabase";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import * as Location from "expo-location";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Image as RNImage, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { floatingTabBar } from "@/lib/tab-bar";

type Coordinates = { latitude: number; longitude: number };

type ActiveCheckin = {
  id: number;
  venueId: number | null;
  venueName: string;
  createdAt: string;
};

type CheckinVisibility = "friends" | "everyone" | "friends_except";

export default function HomeScreen() {
  const colors = useColors();
  const { colorScheme } = useThemeContext();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // Convierte píxeles de la referencia (672 px de ancho) a la pantalla actual.
  const u = (px: number) => Math.round((px * Math.min(width, 500)) / 672);
  const headerTop = Math.max(insets.top, u(190) - 28);
  const router = useRouter();
  const { user } = useAuth({ autoFetch: true });
  const { revision } = useAppRefresh();

  const [activeCheckin, setActiveCheckin] = useState<ActiveCheckin | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [checkinVisibility, setCheckinVisibility] = useState<CheckinVisibility>("friends");
  const [friendOptions, setFriendOptions] = useState<{ id: string; name: string }[]>([]);
  const [excludedFriendIds, setExcludedFriendIds] = useState<string[]>([]);
  const [visibilityMenuOpen, setVisibilityMenuOpen] = useState(false);
  const [exceptPickerOpen, setExceptPickerOpen] = useState(false);
  const hasLoadedHomeOnce = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const prefetchedStoryUrlsRef = useRef(new Set<string>());


  const visibilityLabel = useMemo(() => {
    if (checkinVisibility === "everyone") return "Todos";
    if (checkinVisibility === "friends") return "Amigos";
    const n = excludedFriendIds.length;
    return n > 0 ? `Todos excepto (${n})` : "Todos excepto…";
  }, [checkinVisibility, excludedFriendIds.length]);

  const fetchData = useCallback(async () => {
    if (!user) {
      setActiveCheckin(null);
      return;
    }

    try {
      const { data: checkinData, error: checkinError } = await supabase
        .from("checkins")
        .select("id, venue_id, created_at, venues(name)")
        .eq("user_id", user.id)
        .eq("status", "active")
        .eq("is_active", true)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (checkinError && checkinError.code !== "PGRST116") throw checkinError;
      if (checkinData) {
        const venueInfo = checkinData.venues as unknown as { name?: string } | null;
        setActiveCheckin({
          id: checkinData.id,
          venueId: checkinData.venue_id,
          venueName: venueInfo?.name ?? "Cerca de tu zona",
          createdAt: checkinData.created_at,
        });
      } else {
        setActiveCheckin(null);
      }
    } catch (err) {
      console.error("Error loading home data:", err);
    } finally {
      hasLoadedHomeOnce.current = true;
    }
  }, [user]);

  useEffect(() => {
    void fetchData();
    if (!user) return;
    const channel = supabase
      .channel(`tragos-sociales-home-${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "checkins", filter: `user_id=eq.${user.id}` },
        () => void fetchData(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [fetchData, user]);

  useEffect(() => {
    if (revision === 0) return;
    void fetchData();
  }, [fetchData, revision]);

  useEffect(() => {
    if (!user) {
      setFriendOptions([]);
      return;
    }
    void (async () => {
      const { data: friendships } = await supabase
        .from("friendships")
        .select("user_id, friend_id")
        .eq("status", "accepted")
        .or(`user_id.eq.${user.id},friend_id.eq.${user.id}`);
      const ids = [
        ...new Set(
          ((friendships ?? []) as { user_id: string; friend_id: string }[]).map((row) =>
            row.user_id === user.id ? row.friend_id : row.user_id,
          ),
        ),
      ];
      if (!ids.length) {
        setFriendOptions([]);
        return;
      }
      const { data: profiles } = await supabase.from("public_profiles").select("id, name").in("id", ids);
      setFriendOptions(
        (profiles ?? []).map((profile) => ({
          id: profile.id,
          name: profile.name?.trim() || "Amigo",
        })),
      );
    })();
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void supabase
      .from("stories")
      .select("media_url")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (cancelled) return;
        const urls = [
          ...new Set(
            (data ?? [])
              .map((row) => row.media_url)
              .filter((url): url is string => Boolean(url)),
          ),
        ].filter((url) => !prefetchedStoryUrlsRef.current.has(url));
        urls.forEach((url) => prefetchedStoryUrlsRef.current.add(url));
        void Promise.all(urls.map((url) => RNImage.prefetch(url).catch(() => false)));
      });
    return () => {
      cancelled = true;
    };
  }, [revision, user]);

  const resolveCurrentCoordinates = async (): Promise<Coordinates> => {
    if (Platform.OS === "web") throw new Error("Brindar automáticamente está disponible en el APK móvil.");
    const permission = await Location.getForegroundPermissionsAsync();
    const permissionResult =
      permission.status === Location.PermissionStatus.GRANTED
        ? permission
        : await Location.requestForegroundPermissionsAsync();
    if (permissionResult.status !== Location.PermissionStatus.GRANTED) {
      throw new Error("Permite la ubicación para brindar en el punto donde estás.");
    }
    const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    const { latitude, longitude, accuracy } = current.coords;
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new Error("El GPS devolvió una ubicación inválida. Inténtalo de nuevo.");
    }
    if (accuracy != null && accuracy > 1000) {
      throw new Error("La precisión del GPS es insuficiente. Activa la ubicación precisa e inténtalo de nuevo.");
    }
    return { latitude, longitude };
  };

  const handleCheckIn = async () => {
    if (!user) return;

    if (checkinVisibility === "friends_except" && excludedFriendIds.length === 0) {
      Alert.alert(
        "Elige a quién ocultar",
        "Selecciona al menos un amigo en «Todos excepto…» o elige otra audiencia.",
      );
      setVisibilityMenuOpen(true);
      setExceptPickerOpen(true);
      return;
    }

    try {
      setIsSubmitting(true);
      setVisibilityMenuOpen(false);
      setExceptPickerOpen(false);
      const coordinate = await resolveCurrentCoordinates();
      if (Platform.OS !== "web") await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      const { data, error } = await supabase.rpc("start_my_checkin", {
        p_lat: coordinate.latitude,
        p_lng: coordinate.longitude,
        p_visibility: checkinVisibility,
        p_excluded_user_ids: checkinVisibility === "friends_except" ? excludedFriendIds : [],
        p_allowed_user_ids: [],
      });
      if (error) throw error;
      const result = data as { id: number; venue_id: number | null; venue_name: string | null; created_at: string };

      setActiveCheckin({
        id: result.id,
        venueId: result.venue_id,
        venueName: result.venue_name ?? "Cerca de tu zona",
        createdAt: result.created_at,
      });

      const isExpoGo = Constants.appOwnership === "expo";
      if (Platform.OS !== "web" && !isExpoGo) await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : "No se pudo brindar.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckOut = async () => {
    if (!user) return;
    try {
      setIsSubmitting(true);
      const { error } = activeCheckin
        ? await supabase.rpc("deactivate_my_checkin", { p_checkin_id: activeCheckin.id })
        : { error: null };
      if (error) throw error;
      setActiveCheckin(null);
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : "No se pudo terminar el brindis.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectVisibility = (id: CheckinVisibility) => {
    setCheckinVisibility(id);
    if (id === "friends_except") {
      setExceptPickerOpen(true);
      setVisibilityMenuOpen(false);
      return;
    }
    setExceptPickerOpen(false);
    setVisibilityMenuOpen(false);
  };

  const confirmExceptSelection = () => {
    setCheckinVisibility("friends_except");
    setExceptPickerOpen(false);
    setVisibilityMenuOpen(false);
  };

  const isCheckedIn = Boolean(activeCheckin);

  return (
    <ScreenContainer className="p-0" edges={["left", "right"]}>
      {/* Mapa decorativo de fondo (imagen estática: sin coste de mapa nativo) */}
      <Image
        source={
          colorScheme === "light"
            ? require("@/assets/images/home-map-bg-light.jpg")
            : require("@/assets/images/home-map-bg.jpg")
        }
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        contentFit="cover"
        accessible={false}
      />
      <View style={{ flex: 1 }}>
        <View style={{ paddingTop: headerTop }}>
          <View
            style={{
              height: 56,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 12,
            }}
          >
            <Image
              source={
                colorScheme === "light"
                  ? require("@/assets/brand/wordmark-light.png")
                  : require("@/assets/brand/wordmark-dark.png")
              }
              style={{ width: 152, height: 36 }}
              contentFit="contain"
              accessibilityLabel="Junta2"
            />
            <Pressable
              onPress={() => setMenuOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Abrir menú"
              hitSlop={8}
              style={({ pressed }) => ({ position: "absolute", left: 10, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, opacity: pressed ? 0.7 : 1 })}
            >
              <Ionicons name="menu" size={24} color={colors.foreground} />
            </Pressable>
            <Pressable
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                router.push("/(tabs)/activity");
              }}
              accessibilityRole="button"
              accessibilityLabel="Abrir Notificación"
              hitSlop={8}
              style={({ pressed }) => ({
                position: "absolute",
                right: 10,
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.primary,
                opacity: pressed ? 0.85 : 1,
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <IconSymbol name="bell.fill" size={22} color="#17120E" />
              <ActivityUnreadBadge />
            </Pressable>
          </View>
          <View style={{ marginTop: Math.max(0, u(269) - headerTop - 56 - 8) }}>
            <StoriesScreen bar />
          </View>
        </View>
        <ScrollView contentContainerStyle={{
            paddingHorizontal: u(36),
            paddingTop: Math.max(8, u(221) - 110),
            paddingBottom: floatingTabBar(width, insets.bottom).space + 16,
          }} showsVerticalScrollIndicator={false}>
          <View>
            <View className="items-center gap-2">
              <Text className="text-4xl font-bold text-foreground">
                {isCheckedIn ? "¡Brindis activo!" : "¿Dónde estás?"}
              </Text>
              {isCheckedIn ? (
                <Text className="text-center text-base text-muted">Brindando desde tu ubicación actual</Text>
              ) : null}
            </View>

          <View className="items-center">
            {!isCheckedIn ? (
              <View style={{ width: "100%", alignItems: "center", marginTop: Math.max(10, u(91) - 39), marginBottom: Math.max(4, u(63) - 31), zIndex: 40 }}>
                <View style={{ position: "relative", alignItems: "center", transform: [{ translateX: u(95) }] }}>
                  <View pointerEvents="none" style={{ position: "absolute", top: -8, left: 13, right: 11, height: 30, zIndex: 0 }}>
                    <View style={{ position: "absolute", left: 0, bottom: 0, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }} />
                    <View style={{ position: "absolute", left: 17, top: -5, width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }} />
                    <View style={{ position: "absolute", right: 13, top: -1, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }} />
                    <View style={{ position: "absolute", right: 0, bottom: 0, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }} />
                  </View>
                  <Pressable
                    onPress={() => {
                      setVisibilityMenuOpen((open) => !open);
                      if (visibilityMenuOpen) setExceptPickerOpen(false);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Audiencia del brindis: ${visibilityLabel}. Toca para cambiar.`}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      zIndex: 2,
                    }}
                  >
                    <View pointerEvents="none" style={{ flexDirection: "row", alignItems: "center", marginRight: 1 }}>
                      {["T", "A", "J"].map((initial, index) => (
                        <View key={initial} style={{ width: 20, height: 20, marginLeft: index === 0 ? 0 : -6, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: [colors.primary, "#E58B42", "#8D6E63"][index], borderWidth: 1.5, borderColor: colors.surface, zIndex: 3 - index }}>
                          <Text style={{ color: "#FFFFFF", fontSize: 9, fontWeight: "800" }}>{initial}</Text>
                        </View>
                      ))}
                    </View>
                    <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "700" }}>
                      {visibilityLabel}
                    </Text>
                    <Ionicons name="pencil-outline" size={15} color={colors.foreground} />
                  </Pressable>

                  <View pointerEvents="none" style={{ position: "absolute", left: 17, bottom: -12, width: 22, height: 22, zIndex: 1 }}>
                    <View style={{ position: "absolute", left: 7, top: 0, width: 13, height: 13, borderRadius: 7, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }} />
                    <View style={{ position: "absolute", left: 0, top: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }} />
                  </View>

                  {visibilityMenuOpen ? (
                    <View
                      style={{
                        position: "absolute",
                        top: 44,
                        minWidth: 200,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        paddingVertical: 6,
                        shadowColor: "#000",
                        shadowOpacity: 0.2,
                        shadowRadius: 8,
                        elevation: 8,
                        zIndex: 50,
                      }}
                    >
                      {(
                        [
                          { id: "everyone" as const, label: "Todos" },
                          { id: "friends" as const, label: "Amigos" },
                          { id: "friends_except" as const, label: "Todos excepto…" },
                        ] as const
                      ).map((option) => {
                        const selected = checkinVisibility === option.id && !exceptPickerOpen;
                        const selectedExcept =
                          option.id === "friends_except" && checkinVisibility === "friends_except";
                        const isSelected =
                          option.id === "friends_except" ? selectedExcept : selected;
                        return (
                          <Pressable
                            key={option.id}
                            onPress={() => selectVisibility(option.id)}
                            style={{
                              paddingHorizontal: 14,
                              paddingVertical: 12,
                              backgroundColor: isSelected ? `${colors.primary}18` : "transparent",
                            }}
                          >
                            <Text
                              style={{
                                color: isSelected ? colors.primary : colors.foreground,
                                fontWeight: isSelected ? "700" : "500",
                                fontSize: 14,
                              }}
                            >
                              {option.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}

            <DrinkCircle
              active={isCheckedIn}
              disabled={isSubmitting}
              onToggle={() => {
                if (isCheckedIn) void handleCheckOut();
                else void handleCheckIn();
              }}
              activeColor={colors.success}
              idleColor={colors.primary}
            />

            {!isCheckedIn && exceptPickerOpen ? (
              <View
                className="mt-4 w-full rounded-2xl border p-3"
                style={{ borderColor: colors.border, backgroundColor: colors.surface }}
              >
                <Text className="mb-2 text-center text-xs font-semibold text-muted">
                  Elige a quién ocultar el brindis
                </Text>
                {friendOptions.length === 0 ? (
                  <Text className="text-center text-xs text-muted">Aún no tienes amigos para excluir.</Text>
                ) : (
                  <View className="flex-row flex-wrap justify-center gap-2">
                    {friendOptions.map((friend) => {
                      const selected = excludedFriendIds.includes(friend.id);
                      return (
                        <Pressable
                          key={friend.id}
                          onPress={() =>
                            setExcludedFriendIds((current) =>
                              selected
                                ? current.filter((id) => id !== friend.id)
                                : [...current, friend.id],
                            )
                          }
                          style={{
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: selected ? colors.primary : colors.border,
                            backgroundColor: selected ? `${colors.primary}22` : colors.background,
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                          }}
                        >
                          <Text style={{ color: selected ? colors.primary : colors.muted, fontSize: 12 }}>
                            {friend.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                <Pressable
                  onPress={confirmExceptSelection}
                  style={{
                    marginTop: 12,
                    borderRadius: 12,
                    backgroundColor: colors.primary,
                    paddingVertical: 10,
                    alignItems: "center",
                  }}
                >
                  <Text style={{ color: colors.background, fontWeight: "700" }}>
                    Listo{excludedFriendIds.length ? ` (${excludedFriendIds.length})` : ""}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>

            <View style={{ marginTop: Math.max(20, u(55) - 11) }}>
              <Pressable
                onPress={() => router.push("/(tabs)/map")}
                style={({ pressed }) => ({
                  alignItems: "center",
                  borderRadius: 14,
                  paddingVertical: 14,
                  backgroundColor: colorScheme === "light" ? colors.surface : "#0D0D0D",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text className="font-semibold text-foreground">Ver amigos en el mapa</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </View>
      <SideMenu visible={menuOpen} onClose={() => setMenuOpen(false)} />
    </ScreenContainer>
  );
}
