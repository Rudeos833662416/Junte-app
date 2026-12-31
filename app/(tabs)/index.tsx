import { ScreenContainer } from "@/components/screen-container";
import { DrinkCircle } from "@/components/drink-circle";
import { FriendsToastingPill } from "@/components/friends-toasting-pill";
import { HomePlaceBar } from "@/components/home-place-bar";
import { SideMenu } from "@/components/side-menu";
import StoriesScreen from "@/app/(tabs)/stories";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityUnreadBadge } from "@/components/activity-unread-badge";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useFriendsToasting } from "@/hooks/use-friends-toasting";
import { useHomePlace } from "@/hooks/use-home-place";
import { DRINKS, findDrink, type Drink } from "@/lib/drinks";
import { suggestVenues, venueAtPosition } from "@/lib/home-place";
import { playToastSound } from "@/lib/toast-sound";
import { useThemeContext } from "@/lib/theme-provider";
import { useAppRefresh } from "@/lib/app-refresh";
import { supabase } from "@/lib/supabase";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import * as Location from "expo-location";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { floatingTabBar } from "@/lib/tab-bar";

type Coordinates = { latitude: number; longitude: number };

type ActiveCheckin = {
  id: number;
  venueId: number | null;
  venueName: string | null;
  startedAt: number;
  expiresAt: number;
};

/** Duración que fija `start_my_checkin` en la base de datos. */
const TOAST_MS = 30 * 60_000;
const LAST_DRINK_KEY = "junta2:last-drink:v1";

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
  const [drink, setDrink] = useState<Drink>(DRINKS[0]);
  const { venues, position } = useHomePlace(user?.id, activeCheckin?.id);
  const friendsToasting = useFriendsToasting(user?.id);
  const insideVenue = useMemo(() => venueAtPosition(venues, position), [position, venues]);
  const suggestions = useMemo(() => suggestVenues(venues, position, drink), [drink, position, venues]);

  useEffect(() => {
    void AsyncStorage.getItem(LAST_DRINK_KEY).then((stored) => {
      const last = findDrink(stored);
      if (last) setDrink(last);
    }).catch(() => undefined);
  }, []);

  const changeDrink = useCallback((next: Drink) => {
    setDrink(next);
    void AsyncStorage.setItem(LAST_DRINK_KEY, next.variant).catch(() => undefined);
  }, []);

  // El brindis vence solo: el vaso se vacía a tiempo aunque no llegue ningún aviso.
  useEffect(() => {
    if (!activeCheckin) return;
    const timer = setTimeout(() => setActiveCheckin(null), Math.max(0, activeCheckin.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [activeCheckin]);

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
        .select("id, venue_id, created_at, expires_at, venues(name)")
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
          venueName: venueInfo?.name ?? null,
          startedAt: Date.parse(checkinData.created_at),
          expiresAt: checkinData.expires_at ? Date.parse(checkinData.expires_at) : Date.parse(checkinData.created_at) + TOAST_MS,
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
        venueName: result.venue_name,
        startedAt: Date.parse(result.created_at),
        expiresAt: Date.parse(result.created_at) + TOAST_MS,
      });
      void playToastSound();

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
            <HomePlaceBar
              drink={drink}
              toastingAt={activeCheckin ? (activeCheckin.venueName ? { name: activeCheckin.venueName, venue: venues.find((venue) => venue.id === activeCheckin.venueId) ?? null } : null) : undefined}
              inside={insideVenue}
              suggestions={suggestions}
            />

          <View className="items-center">
            {!isCheckedIn ? (
              <View style={{ width: "100%", alignItems: "center", marginTop: 12, marginBottom: Math.max(16, u(90) - 17), zIndex: 40 }}>
                <View style={{ position: "relative", alignItems: "center" }}>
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
                      minHeight: 40,
                      paddingHorizontal: 16,
                      paddingVertical: 8,
                    }}
                  >
                    <Ionicons name={checkinVisibility === "everyone" ? "earth" : "people"} size={17} color={colors.primary} />
                    <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "700" }}>
                      {visibilityLabel}
                    </Text>
                    <Ionicons name={visibilityMenuOpen ? "chevron-up" : "chevron-down"} size={15} color={colors.foreground} />
                  </Pressable>

                  {visibilityMenuOpen ? (
                    <View
                      style={{
                        position: "absolute",
                        top: 46,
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
            ) : <View style={{ height: 32 }} />}

            <DrinkCircle
              drink={drink}
              onDrinkChange={changeDrink}
              active={isCheckedIn}
              startedAt={activeCheckin?.startedAt ?? null}
              expiresAt={activeCheckin?.expiresAt ?? null}
              disabled={isSubmitting}
              onToggle={() => {
                if (isCheckedIn) void handleCheckOut();
                else void handleCheckIn();
              }}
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

            <View style={{ marginTop: Math.max(24, u(103) - 17) }}>
              <FriendsToastingPill activity={friendsToasting} />
            </View>
          </View>
        </ScrollView>
      </View>
      <SideMenu visible={menuOpen} onClose={() => setMenuOpen(false)} />
    </ScreenContainer>
  );
}
