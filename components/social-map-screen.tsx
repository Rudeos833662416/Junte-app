import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { BRINDIS_MARKER_ANCHOR, BrindisMapMarkerIcon } from "@/components/brindis-map-marker-icon";
import { MapEventCarousel } from "@/components/map-event-carousel";
import { MapProfileAvatar } from "@/components/map-profile-avatar";
import { useAuth } from "@/hooks/use-auth";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { useMapEvents } from "@/hooks/use-map-events";
import { useAppRefresh } from "@/lib/app-refresh";
import { filterMapEvents } from "@/lib/map-events";
import { fetchMapActivity, filterFriendBrindisMarkers, type FriendCheckinMarker } from "@/lib/friend-checkins";
import { computeAdminVenueHotZones, computeHotZoneCluster, haversineMeters, spreadNearbyMarkers, HOT_ZONE_RADIUS_METERS, type HotZoneCluster } from "@/lib/map-hotspots";
import { syncProfileLocation } from "@/lib/location-sharing";
import { distanceInKm, filterMapVenues, formatVenueDistance, normalizeMapVenue, VENUE_CATEGORIES, VENUE_CATEGORY_LABELS, venueCategoryIcon, venueStatusLabel, type MapVenue, type VenueCategory } from "@/lib/map-venues";
import { supabase } from "@/lib/supabase";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import { Image as ExpoImage } from "expo-image";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import MapView, { Circle, Marker, PROVIDER_GOOGLE, type Region } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";

type Coordinates = { latitude: number; longitude: number };
type TopVenueMarker = { id: number; name: string; latitude: number; longitude: number; admin_rank: number };

type SocialMapScreenProps = { useGoogleProvider?: boolean };
const LOCATION_OPTIONS: Location.LocationOptions = { accuracy: Location.Accuracy.Balanced, timeInterval: 15_000, distanceInterval: 25 };
const mapRegionFor = (coordinates: Coordinates): Region => ({ ...coordinates, latitudeDelta: 0.02, longitudeDelta: 0.02 });

const CLEAN_MAP_STYLE = [
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "labels", stylers: [{ visibility: "off" }] },
];

// zIndex coherentes: el elemento activo siempre queda arriba y los brindis sobre los locales.
const Z_HOT_ZONE = 2;
const Z_BRINDIS = 20;
const Z_VENUE = 50;
const Z_TOP_VENUE = 55;
const Z_SELECTED = 100;
// Acercamiento al tocar el pin de un local (nivel de calle) y espacio reservado para el
// encabezado (arriba) y la tarjeta inferior (abajo), de modo que pin y tarjeta se vean.
const VENUE_FOCUS_ZOOM = 17;
const VENUE_FOCUS_ALTITUDE = 300;
const VENUE_FOCUS_TOP_RESERVE = 160;
const VENUE_FOCUS_BOTTOM_RESERVE = 230;

function topVenueAsMapVenue(venue: TopVenueMarker): MapVenue {
  return {
    id: venue.id,
    name: venue.name,
    category: "other",
    latitude: venue.latitude,
    longitude: venue.longitude,
    address: null,
    city: null,
    admin_photo_url: null,
    rating: null,
    opening_hours: null,
    status: "open",
    active_promotion: null,
  } as MapVenue;
}

function venueColor(category: VenueCategory) {
  if (category === "club") return "#A855F7";
  if (category === "event") return "#F43F5E";
  if (category === "cafe") return "#14B8A6";
  if (category === "restaurant") return "#EF4444";
  if (category === "bar") return "#F59E0B";
  return "#64748B";
}

export function SocialMapScreen({ useGoogleProvider = false }: SocialMapScreenProps) {
  const colors = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ focusLat?: string; focusLng?: string; focusName?: string; focusVenueId?: string }>();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { user } = useAuth({ autoFetch: true });
  const { revision } = useAppRefresh();
  const isAdmin = useIsAdmin(user?.id) === true;
  const mapEvents = useMapEvents(user?.id);
  const mapRef = useRef<MapView | null>(null);
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const venueReconcileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const venueRequestIdRef = useRef(0);
  const checkinRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canSyncLocationRef = useRef(false);
  const didCenterInitiallyRef = useRef(false);
  const dismissedFocusVenueIdRef = useRef<string | null>(null);
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [visibleRegion, setVisibleRegion] = useState<Region | null>(null);
  const [isActive, setIsActive] = useState(false);
  const [activeCheckinCoords, setActiveCheckinCoords] = useState<Coordinates | null>(null);
  const [friendMarkers, setFriendMarkers] = useState<FriendCheckinMarker[]>([]);
  const [topVenues, setTopVenues] = useState<TopVenueMarker[]>([]);
  const [venues, setVenues] = useState<MapVenue[]>([]);
  const [selectedVenue, setSelectedVenue] = useState<MapVenue | null>(null);
  const [selectedFriend, setSelectedFriend] = useState<FriendCheckinMarker | null>(null);
  const [showPublicProfileBadge, setShowPublicProfileBadge] = useState(false);
  const [category, setCategory] = useState<VenueCategory>("all");
  const [permission, setPermission] = useState<Location.PermissionStatus | "checking">("checking");
  const [servicesEnabled, setServicesEnabled] = useState<boolean | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [venuesError, setVenuesError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  // Google solo avisa onMapLoaded cuando pinta el fondo: sin red o con la clave rechazada no llega.
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapStalled, setMapStalled] = useState(false);
  const [trackVenueViews, setTrackVenueViews] = useState(true);
  const [trackBrindisViews, setTrackBrindisViews] = useState(true);
  const brindisBitmapReadyCountRef = useRef(0);
  const expectedBrindisBitmapsRef = useRef(0);
  const knownBrindisIconsRef = useRef<Set<string>>(new Set());
  const brindisTrackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [is3D, setIs3D] = useState(false);
  const [isRealistic, setIsRealistic] = useState(false);
  const loadVenuesRef = useRef<() => Promise<boolean>>(async () => false);
  const loadTopVenuesRef = useRef<() => Promise<void>>(async () => undefined);
  const loadFriendMarkersRef = useRef<() => Promise<void>>(async () => undefined);
  const loadActiveStateRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshMapRef = useRef<() => Promise<void>>(async () => undefined);
  const mapVenueFromRowRef = useRef<(venue: any) => MapVenue | null>(() => null);

  const mapVenueFromRow = useCallback((venue: any): MapVenue | null => normalizeMapVenue(venue), []);
  const loadVenues = useCallback(async () => {
    const requestId = ++venueRequestIdRef.current;
    const cacheKey = "junta2:map-venues:v1";
    const cachedPromise = AsyncStorage.getItem(cacheKey);
    const region = visibleRegion ?? (coordinates ? mapRegionFor(coordinates) : null);
    let query = supabase.from("venues").select("id, name, category, latitude, longitude, address, city, admin_photo_url, rating, opening_hours, venue_status, active_promotion").neq("source", "device").not("latitude", "is", null).not("longitude", "is", null);
    if (region) {
      const latRadius = Math.max(region.latitudeDelta / 2, 0.01);
      const lngRadius = Math.max(region.longitudeDelta / 2, 0.01);
      query = query.gte("latitude", region.latitude - latRadius).lte("latitude", region.latitude + latRadius).gte("longitude", region.longitude - lngRadius).lte("longitude", region.longitude + lngRadius);
    }
    const { data, error } = await query.limit(200);
    if (requestId !== venueRequestIdRef.current) return false;
    if (error) {
      try {
        const raw = await cachedPromise;
        const parsed = raw ? JSON.parse(raw) as unknown : [];
        if (Array.isArray(parsed)) setVenues(parsed as MapVenue[]);
      } catch { /* El snapshot corrupto no debe bloquear el mapa. */ }
      console.warn("Venue pins unavailable:", error.message);
      setVenuesError("La conexión no permitió cargar los locales.");
      return false;
    }
    setVenuesError(null);
    const nextVenues = (data ?? []).map(mapVenueFromRow).filter((venue): venue is MapVenue => Boolean(venue));
    const cachedRaw = await cachedPromise.catch(() => null);
    let cachedVenues: MapVenue[] = [];
    try {
      const parsed = cachedRaw ? JSON.parse(cachedRaw) as unknown : [];
      if (Array.isArray(parsed)) cachedVenues = parsed as MapVenue[];
    } catch { /* El snapshot corrupto se descarta. */ }
    const cachedById = new Map(cachedVenues.map((venue) => [venue.id, venue]));
    const serverIds = new Set(nextVenues.map((venue) => venue.id));
    const currentRegion = visibleRegion ?? (coordinates ? mapRegionFor(coordinates) : null);
    const isInside = (venue: MapVenue) => {
      if (!currentRegion) return true;
      const latRadius = Math.max(currentRegion.latitudeDelta / 2, 0.01);
      const lngRadius = Math.max(currentRegion.longitudeDelta / 2, 0.01);
      return venue.latitude >= currentRegion.latitude - latRadius && venue.latitude <= currentRegion.latitude + latRadius && venue.longitude >= currentRegion.longitude - lngRadius && venue.longitude <= currentRegion.longitude + lngRadius;
    };
    const mergedVenues = [...cachedById.values()].filter((venue) => !isInside(venue) || serverIds.has(venue.id));
    for (const venue of nextVenues) {
      const index = mergedVenues.findIndex((item) => item.id === venue.id);
      if (index >= 0) mergedVenues[index] = venue;
      else mergedVenues.push(venue);
    }
    const signature = (items: MapVenue[]) => items.map((item) => `${item.id}:${item.category}`).join("|");
    if (signature(venues) !== signature(mergedVenues)) setVenues(mergedVenues);
    void AsyncStorage.setItem(cacheKey, JSON.stringify(mergedVenues.slice(-500))).catch(() => undefined);
    return true;
  }, [coordinates, mapVenueFromRow, venues, visibleRegion]);
  const visibleEvents = useMemo(() => filterMapEvents(mapEvents, category), [category, mapEvents]);
  const visibleVenues = useMemo(() => filterMapVenues(venues, category), [category, venues]);

  const visibleVenuesSignature = useMemo(
    () => visibleVenues.map((venue) => `${venue.id}:${venue.category}`).join("|"),
    [visibleVenues],
  );

  const loadTopVenues = useCallback(async () => {
    const { data } = await supabase.from("venues").select("id, name, latitude, longitude, admin_rank").neq("source", "device").not("admin_rank", "is", null).not("latitude", "is", null).not("longitude", "is", null).order("admin_rank", { ascending: true }).limit(5);
    setTopVenues((data ?? []).filter((venue) => venue.latitude != null && venue.longitude != null) as TopVenueMarker[]);
  }, []);
  const loadFriendMarkers = useCallback(async () => {
    if (!user) {
      setFriendMarkers([]);
      return;
    }
    try {
      const activity = await fetchMapActivity();
      const nextMarkers = filterFriendBrindisMarkers(activity.markers, { excludeUserId: user.id });
      setFriendMarkers((current) => {
        const currentSignature = current.map((marker) => `${marker.userId}:${marker.latitude}:${marker.longitude}:${marker.venueName}:${marker.createdAt}`).join("|");
        const nextSignature = nextMarkers.map((marker) => `${marker.userId}:${marker.latitude}:${marker.longitude}:${marker.venueName}:${marker.createdAt}`).join("|");
        return currentSignature === nextSignature ? current : nextMarkers;
      });
    } catch (error) {
      console.warn("Friend markers unavailable:", error);
    }
  }, [user]);
  const loadActiveState = useCallback(async () => {
    if (!user) {
      setIsActive(false);
      setActiveCheckinCoords(null);
      return;
    }
    const { data, error } = await supabase
      .from("checkins")
      .select("id, is_active, expires_at, venues(id, name, latitude, longitude)")
      .eq("user_id", user.id)
      .eq("status", "active")
      .eq("is_active", true)
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();
    if (error) return;
    const active = Boolean(data);
    setIsActive(active);
    const venue = data?.venues as { id?: number; name?: string | null; latitude?: number | null; longitude?: number | null } | null;
    if (active && venue?.latitude != null && venue?.longitude != null) {
      setActiveCheckinCoords({ latitude: venue.latitude, longitude: venue.longitude });
    } else {
      setActiveCheckinCoords(null);
    }
  }, [user]);
  const scheduleCheckinRefresh = useCallback(() => {
    if (checkinRefreshTimerRef.current) clearTimeout(checkinRefreshTimerRef.current);
    checkinRefreshTimerRef.current = setTimeout(() => {
      checkinRefreshTimerRef.current = null;
      void Promise.all([loadFriendMarkersRef.current(), loadActiveStateRef.current()]);
    }, 220);
  }, []);

  const refreshMap = useCallback(async () => {
    setIsRefreshing(true);
    setErrorMessage(null);
    try {
      await Promise.all([loadVenues(), loadFriendMarkers(), loadTopVenues(), loadActiveState()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [loadActiveState, loadFriendMarkers, loadTopVenues, loadVenues]);

  loadVenuesRef.current = loadVenues;
  loadTopVenuesRef.current = loadTopVenues;
  loadFriendMarkersRef.current = loadFriendMarkers;
  loadActiveStateRef.current = loadActiveState;
  refreshMapRef.current = refreshMap;
  mapVenueFromRowRef.current = mapVenueFromRow;

  useEffect(() => {
    void refreshMapRef.current();
    const channel = supabase.channel(`junta2-map-${user?.id ?? "public"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "venues" }, (payload) => {
        const row = payload.eventType === "DELETE" ? payload.old : payload.new;
        if (payload.eventType !== "DELETE" && row.source === "device") return;
        if (payload.eventType === "DELETE") setVenues((current) => current.filter((venue) => venue.id !== row.id));
        else setVenues((current) => { const next = mapVenueFromRowRef.current(row); return next ? [...current.filter((venue) => venue.id !== next.id), next] : current; });
        if (venueReconcileTimerRef.current) clearTimeout(venueReconcileTimerRef.current);
        venueReconcileTimerRef.current = setTimeout(() => { void loadVenuesRef.current(); void loadTopVenuesRef.current(); }, 350);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "checkins" }, scheduleCheckinRefresh)
      .subscribe((status) => { if (status === "SUBSCRIBED") void refreshMapRef.current(); });
    return () => {
      if (venueReconcileTimerRef.current) clearTimeout(venueReconcileTimerRef.current);
      if (checkinRefreshTimerRef.current) clearTimeout(checkinRefreshTimerRef.current);
      void supabase.removeChannel(channel);
    };
  }, [scheduleCheckinRefresh, user?.id]);

  useEffect(() => {
    if (revision > 0) void refreshMapRef.current();
  }, [revision]);

  useEffect(() => {
    if (!visibleRegion) return;
    const timer = setTimeout(() => void loadVenues(), 350);
    return () => clearTimeout(timer);
  }, [loadVenues, visibleRegion]);

  const applyLocation = useCallback((location: Location.LocationObject) => { const next = { latitude: location.coords.latitude, longitude: location.coords.longitude }; setCoordinates(next); if (canSyncLocationRef.current && user) void syncProfileLocation(user.id, next.latitude, next.longitude); setErrorMessage(null); }, [user]);
  const startTracking = useCallback(async (allowPrompt = false) => {
    if (Platform.OS === "web") { setPermission(Location.PermissionStatus.DENIED); setErrorMessage("La ubicación real solo está disponible en la aplicación móvil."); return; }
    setIsRefreshing(true); setErrorMessage(null); subscriptionRef.current?.remove(); subscriptionRef.current = null;
    try {
      const enabled = await Location.hasServicesEnabledAsync(); setServicesEnabled(enabled); if (!enabled) { setErrorMessage("Activa el servicio de ubicación del teléfono para continuar."); return; }
      if (user) { const { data: privacy } = await supabase.from("profiles").select("is_public, discoverable_nearby, location_sharing").eq("id", user.id).maybeSingle(); canSyncLocationRef.current = Boolean(privacy?.is_public && privacy?.discoverable_nearby && privacy?.location_sharing); }
      const currentPermission = await Location.getForegroundPermissionsAsync();
      const permissionResult = currentPermission.status === Location.PermissionStatus.GRANTED
        ? currentPermission
        : currentPermission.status === Location.PermissionStatus.UNDETERMINED && !allowPrompt
          ? currentPermission
          : await Location.requestForegroundPermissionsAsync();
      setPermission(permissionResult.status);
      if (permissionResult.status === Location.PermissionStatus.UNDETERMINED) {
        setErrorMessage("Confirma primero el consentimiento de ubicación para activar el mapa.");
        return;
      }
      if (permissionResult.status !== Location.PermissionStatus.GRANTED) { setErrorMessage("Permite la ubicación mientras usas Junta2 para mostrarte en el mapa."); return; }
      applyLocation(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: true })); subscriptionRef.current = await Location.watchPositionAsync(LOCATION_OPTIONS, applyLocation);
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : "No pudimos obtener tu ubicación."); } finally { setIsRefreshing(false); }
  }, [applyLocation, user]);
  useEffect(() => { void startTracking(); return () => { subscriptionRef.current?.remove(); subscriptionRef.current = null; canSyncLocationRef.current = false; }; }, [startTracking]);

  const cameraFor = (next: Coordinates, perspective3D: boolean) => ({ center: next, pitch: perspective3D ? 48 : 0, heading: 0, altitude: perspective3D ? 980 : 1500, zoom: perspective3D ? 15.5 : 14.5 });
  useEffect(() => { if (!mapReady) return; const latitude = Number(params.focusLat); const longitude = Number(params.focusLng); if (Number.isFinite(latitude) && Number.isFinite(longitude)) mapRef.current?.animateCamera(cameraFor({ latitude, longitude }, is3D), { duration: 520 }); }, [is3D, mapReady, params.focusLat, params.focusLng]);
  useEffect(() => {
    if (!params.focusVenueId || !venues.length || String(params.focusVenueId) === dismissedFocusVenueIdRef.current) return;
    const venue = venues.find((item) => String(item.id) === String(params.focusVenueId));
    if (!venue) return;
    setSelectedVenue(venue);
    if (mapReady) mapRef.current?.animateCamera(cameraFor(venue, is3D), { duration: 520 });
  }, [is3D, mapReady, params.focusVenueId, venues]);
  useEffect(() => { if (!coordinates || !mapReady || didCenterInitiallyRef.current || params.focusLat || params.focusVenueId) return; didCenterInitiallyRef.current = true; mapRef.current?.animateToRegion(mapRegionFor(coordinates), 420); }, [coordinates, mapReady, params.focusLat, params.focusVenueId]);

  // Sin ubicación el mapa abría sobre el océano (0,0): se centra en los locales hasta tener GPS.
  const didCenterOnVenuesRef = useRef(false);
  useEffect(() => {
    if (coordinates || !mapReady || !venues.length || didCenterOnVenuesRef.current || didCenterInitiallyRef.current || params.focusLat || params.focusVenueId) return;
    didCenterOnVenuesRef.current = true;
    mapRef.current?.animateToRegion(mapRegionFor(venues[0]), 420);
  }, [coordinates, mapReady, params.focusLat, params.focusVenueId, venues]);
  useEffect(() => {
    if (!mapReady || mapLoaded) return;
    const timer = setTimeout(() => setMapStalled(true), 12_000);
    return () => clearTimeout(timer);
  }, [mapLoaded, mapReady]);

  const distanceLabel = selectedVenue && coordinates ? formatVenueDistance(distanceInKm(coordinates, selectedVenue)) : "Distancia no disponible";
  const openVenueProfile = () => { if (!selectedVenue) return; router.push({ pathname: "/(tabs)/events", params: { venueId: String(selectedVenue.id) } }); };
  const handleVenuePress = useCallback((venue: MapVenue) => {
    dismissedFocusVenueIdRef.current = null;
    setSelectedFriend(null);
    setSelectedVenue(venue);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setShowPublicProfileBadge(false);
    if (!selectedFriend || !user?.id || selectedFriend.userId === user.id) return;
    void (async () => {
      try {
        const otherId = selectedFriend.userId;
        const [{ data: profile }, { data: friendshipRows }] = await Promise.all([
          supabase.from("profiles").select("is_public").eq("id", otherId).maybeSingle(),
          supabase.from("friendships").select("id, status, user_id, friend_id")
            .or(`and(user_id.eq.${user.id},friend_id.eq.${otherId}),and(user_id.eq.${otherId},friend_id.eq.${user.id})`)
            .limit(5),
        ]);
        if (cancelled) return;
        const rows = (friendshipRows ?? []) as { status: string }[];
        const isFriend = rows.some((row) => row.status === "accepted");
        const hasPending = rows.some((row) => row.status === "pending");
        const isPublic = Boolean((profile as { is_public?: boolean } | null)?.is_public);
        setShowPublicProfileBadge(isPublic && !isFriend && !hasPending);
      } catch {
        if (!cancelled) setShowPublicProfileBadge(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedFriend, user?.id]);

  const handleFriendPress = useCallback((friend: FriendCheckinMarker) => {
    setSelectedVenue(null);
    setSelectedFriend(friend);
  }, []);
  // Acerca la cámara a las coordenadas EXACTAS del local y desplaza el centro para que el pin
  // quede en la franja libre entre el encabezado y la tarjeta inferior.
  const focusVenueOnMap = useCallback((target: Coordinates) => {
    if (!mapReady || !mapRef.current) return;
    const freeTop = insets.top + VENUE_FOCUS_TOP_RESERVE;
    const freeBottom = windowHeight - (insets.bottom + VENUE_FOCUS_BOTTOM_RESERVE);
    const pinFraction = Math.min(0.72, Math.max(0.28, (freeTop + Math.max(0, freeBottom - freeTop) / 2) / windowHeight));
    const latitudePerDp = (360 / (256 * 2 ** VENUE_FOCUS_ZOOM)) * Math.cos((target.latitude * Math.PI) / 180);
    const visibleLatitudeSpan = latitudePerDp * windowHeight;
    const center = { latitude: target.latitude + visibleLatitudeSpan * (pinFraction - 0.5), longitude: target.longitude };
    mapRef.current.animateCamera(
      { center, zoom: VENUE_FOCUS_ZOOM, pitch: is3D ? 48 : 0, heading: 0, altitude: VENUE_FOCUS_ALTITUDE },
      { duration: 520 },
    );
  }, [insets.bottom, insets.top, is3D, mapReady, windowHeight]);
  const handleVenueMarkerPress = useCallback((venue: MapVenue) => {
    handleVenuePress(venue);
    focusVenueOnMap(venue);
  }, [focusVenueOnMap, handleVenuePress]);
  const handleHotZonePress = useCallback((venueId: number | null | undefined) => {
    if (venueId == null) return;
    const full = venues.find((item) => item.id === venueId);
    if (full) {
      handleVenueMarkerPress(full);
      return;
    }
    const top = topVenues.find((item) => item.id === venueId);
    if (top) handleVenueMarkerPress(topVenueAsMapVenue(top));
  }, [handleVenueMarkerPress, topVenues, venues]);
  const dismissVenuePreview = () => {
    if (params.focusVenueId) dismissedFocusVenueIdRef.current = String(params.focusVenueId);
    setSelectedVenue(null);
    router.setParams({ focusVenueId: undefined, focusLat: undefined, focusLng: undefined, focusName: undefined });
  };
  const activeFriendMarkers = useMemo(
    () => filterFriendBrindisMarkers(friendMarkers, { excludeUserId: user?.id }),
    [friendMarkers, user?.id],
  );
  const selfBrindisMarker = useMemo(() => {
    const pin = activeCheckinCoords ?? coordinates;
    if (!isActive || !user || !pin) return null;
    return {
      id: -1,
      userId: user.id,
      name: "Tú",
      venueName: "Tu brindis",
      latitude: pin.latitude,
      longitude: pin.longitude,
      createdAt: new Date().toISOString(),
    } satisfies FriendCheckinMarker;
  }, [activeCheckinCoords, coordinates, isActive, user]);
  const brindisPoints = useMemo(() => {
    const points = activeFriendMarkers.map((m) => ({ id: m.id, latitude: m.latitude, longitude: m.longitude }));
    if (selfBrindisMarker) {
      points.push({ id: selfBrindisMarker.id, latitude: selfBrindisMarker.latitude, longitude: selfBrindisMarker.longitude });
    }
    return points;
  }, [activeFriendMarkers, selfBrindisMarker]);

  const adminVenueAnchors = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; latitude: number; longitude: number }>();
    for (const venue of venues) {
      if (Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)) {
        byId.set(venue.id, { id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude });
      }
    }
    for (const venue of topVenues) {
      if (Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)) {
        byId.set(venue.id, { id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude });
      }
    }
    return [...byId.values()];
  }, [topVenues, venues]);

  const adminVenueHotZones = useMemo(
    () => computeAdminVenueHotZones(adminVenueAnchors, brindisPoints, HOT_ZONE_RADIUS_METERS, 3),
    [adminVenueAnchors, brindisPoints],
  );

  const displayHotZones: HotZoneCluster[] = useMemo(() => {
    if (adminVenueHotZones.length) return adminVenueHotZones;
    const peer = computeHotZoneCluster(brindisPoints, HOT_ZONE_RADIUS_METERS, 3);
    if (!peer) return [];
    let nearest: (typeof adminVenueAnchors)[number] | null = null;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const venue of adminVenueAnchors) {
      const meters = haversineMeters(peer.center, venue);
      if (meters <= HOT_ZONE_RADIUS_METERS && meters < nearestDist) {
        nearestDist = meters;
        nearest = venue;
      }
    }
    if (!nearest) return [];
    return [{
      ...peer,
      center: { latitude: nearest.latitude, longitude: nearest.longitude },
      radiusMeters: HOT_ZONE_RADIUS_METERS,
      venueId: nearest.id,
      venueName: nearest.name,
    }];
  }, [adminVenueHotZones, adminVenueAnchors, brindisPoints]);

  const spreadBrindisMarkers = useMemo(() => {
    // Un marcador visible por userId (el propio Brindis tiene prioridad).
    const byUser = new Map<string, FriendCheckinMarker>();
    for (const marker of activeFriendMarkers) {
      byUser.set(marker.userId, marker);
    }
    if (selfBrindisMarker) {
      byUser.set(selfBrindisMarker.userId, selfBrindisMarker);
    }
    return spreadNearbyMarkers([...byUser.values()]);
  }, [activeFriendMarkers, selfBrindisMarker]);

  // Android Marker: solo se vuelve a trackear cuando aparece una lata NUEVA (usuario o nombre nuevos).
  // Mover un marcador (GPS, spreadNearbyMarkers) no repinta su bitmap, así que no hay parpadeo ni
  // desenfoque. El temporizador no se cancela al cambiar la firma para que el trackeo siempre termine.
  const brindisIconSignature = useMemo(
    () => spreadBrindisMarkers.map((marker) => `${marker.userId}:${marker.name}`).join("\n"),
    [spreadBrindisMarkers],
  );
  useEffect(() => {
    const keys = brindisIconSignature ? brindisIconSignature.split("\n") : [];
    const fresh = keys.filter((key) => !knownBrindisIconsRef.current.has(key)).length;
    knownBrindisIconsRef.current = new Set(keys);
    if (!fresh) return;
    brindisBitmapReadyCountRef.current = 0;
    expectedBrindisBitmapsRef.current = fresh;
    setTrackBrindisViews(true);
    if (brindisTrackTimerRef.current) clearTimeout(brindisTrackTimerRef.current);
    brindisTrackTimerRef.current = setTimeout(() => {
      brindisTrackTimerRef.current = null;
      setTrackBrindisViews(false);
    }, 1600);
  }, [brindisIconSignature]);
  useEffect(() => () => {
    if (brindisTrackTimerRef.current) clearTimeout(brindisTrackTimerRef.current);
  }, []);

  // Locales, destacados y etiquetas de zona caliente: se repintan solo cuando cambia su contenido.
  const hotZoneSignature = useMemo(
    () => displayHotZones.map((zone) => `${zone.venueId ?? zone.memberIds.join("-")}:${zone.count}`).join("|"),
    [displayHotZones],
  );
  useEffect(() => {
    if (!visibleVenuesSignature && !hotZoneSignature) return;
    setTrackVenueViews(true);
    const timer = setTimeout(() => setTrackVenueViews(false), 750);
    return () => clearTimeout(timer);
  }, [hotZoneSignature, visibleVenuesSignature]);

  const onBrindisBitmapReady = useCallback(() => {
    brindisBitmapReadyCountRef.current += 1;
    if (brindisBitmapReadyCountRef.current >= Math.max(1, expectedBrindisBitmapsRef.current)) {
      setTimeout(() => setTrackBrindisViews(false), 80);
    }
  }, []);

  const friendBrindisCount = activeFriendMarkers.length + (selfBrindisMarker ? 1 : 0);
  const statusText =
    friendBrindisCount === 1
      ? "1 brindis activo en el mapa"
      : friendBrindisCount > 1
        ? `${friendBrindisCount} brindis activos en el mapa`
        : "Mapa en tiempo real";
  const refreshPanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dy > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
    onPanResponderRelease: (_, gesture) => { if (gesture.dy > 48 && !isRefreshing) void refreshMap(); },
  }), [isRefreshing, refreshMap]);

  return (
    <View style={[styles.root, { backgroundColor: colors.abyss }]}>
      <StatusBar style="light" translucent backgroundColor="transparent" />
      <MapView ref={mapRef} style={StyleSheet.absoluteFill} provider={useGoogleProvider ? PROVIDER_GOOGLE : undefined} initialRegion={coordinates ? mapRegionFor(coordinates) : undefined} initialCamera={coordinates ? cameraFor(coordinates, is3D) : undefined} mapType={isRealistic ? "satellite" : "standard"} customMapStyle={isRealistic ? undefined : CLEAN_MAP_STYLE} pitchEnabled rotateEnabled showsBuildings={false} showsPointsOfInterest={false} showsCompass={false} showsUserLocation={false} showsMyLocationButton={false} loadingEnabled={false} moveOnMarkerPress={false} onMapReady={() => setMapReady(true)} onMapLoaded={() => setMapLoaded(true)} onRegionChangeComplete={setVisibleRegion}>
        {visibleVenues.map((venue) => (
          <Marker
            key={`venue-${venue.id}`}
            coordinate={{ latitude: venue.latitude, longitude: venue.longitude }}
            onPress={() => handleVenueMarkerPress(venue)}
            anchor={{ x: 0.5, y: 1 }}
            tracksViewChanges={trackVenueViews}
            zIndex={selectedVenue?.id === venue.id ? Z_SELECTED + 20 : Z_VENUE}
            accessibilityLabel={`Local ${venue.name}, ${VENUE_CATEGORY_LABELS[venue.category]}`}
          >
            <View style={styles.pinHitbox} pointerEvents="none">
              <View style={styles.pinWrap}>
                <View style={[styles.venuePin, { backgroundColor: venueColor(venue.category) }]}>
                  <MaterialIcons name={venueCategoryIcon(venue.category)} size={18} color="#FFFFFF" />
                </View>
                <View style={[styles.pinTail, { borderTopColor: venueColor(venue.category) }]} />
              </View>
            </View>
          </Marker>
        ))}
        
        {topVenues.filter((venue) => !venues.some((item) => item.id === venue.id)).map((venue) => (
          <Marker
            key={`top-venue-${venue.id}`}
            coordinate={{ latitude: venue.latitude, longitude: venue.longitude }}
            onPress={() => handleVenueMarkerPress(topVenueAsMapVenue(venue))}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={trackVenueViews}
            zIndex={selectedVenue?.id === venue.id ? Z_SELECTED + 20 : Z_TOP_VENUE}
            accessibilityLabel={`Local destacado ${venue.name}, número ${venue.admin_rank}`}
          >
            <View style={styles.starMarker} pointerEvents="none">
              <MaterialIcons name="star" size={34} color="#F4C542" />
              <Text style={styles.starMarkerRank}>{venue.admin_rank}</Text>
            </View>
          </Marker>
        ))}
        {displayHotZones.map((zone) => (
          <Fragment key={`hotzone-${zone.venueId ?? zone.memberIds.join("-")}`}>
            <Circle center={zone.center} radius={zone.radiusMeters} fillColor="rgba(239, 68, 68, 0.18)" strokeColor="rgba(248, 113, 113, 0.82)" strokeWidth={2} zIndex={1} />
            <Marker
              coordinate={zone.center}
              anchor={{ x: 0.5, y: 0.5 }}
              tracksViewChanges={trackVenueViews}
              zIndex={Z_HOT_ZONE}
              onPress={() => handleHotZonePress(zone.venueId)}
            >
              <View style={styles.hotZoneLabel} pointerEvents="none">
                <Text style={styles.hotZoneLabelText}>{zone.count} Brindis{zone.venueName ? ` · ${zone.venueName}` : ""}</Text>
              </View>
            </Marker>
          </Fragment>
        ))}
        {spreadBrindisMarkers.map((friend) => {
          const isSelected = selectedFriend?.userId === friend.userId;
          const selectFriend = () => {
            handleFriendPress({
              id: friend.id,
              userId: friend.userId,
              name: friend.name,
              venueName: friend.venueName,
              latitude: friend.trueLatitude,
              longitude: friend.trueLongitude,
              createdAt: friend.createdAt,
            });
            mapRef.current?.animateCamera({ center: { latitude: friend.trueLatitude, longitude: friend.trueLongitude } }, { duration: 320 });
          };
          return (
            <Marker
              key={`brindis-${friend.userId}`}
              coordinate={{ latitude: friend.latitude, longitude: friend.longitude }}
              onPress={selectFriend}
              tracksViewChanges={trackBrindisViews}
              zIndex={isSelected ? Z_SELECTED + 40 : Z_BRINDIS + friend.spreadIndex}
              anchor={BRINDIS_MARKER_ANCHOR}
              accessibilityLabel={`${friend.name}, brindis activo en ${friend.venueName}`}
            >
              <BrindisMapMarkerIcon name={friend.name} onBitmapReady={onBrindisBitmapReady} />
            </Marker>
          );
        })}
      </MapView>

      <View style={styles.headerWrap}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}><Text style={styles.headerTitle}>Descubre cerca</Text><View style={styles.headerActions}><Pressable accessibilityRole="button" accessibilityLabel={isRealistic ? "Cambiar a mapa estilizado" : "Cambiar a mapa satélite"} onPress={() => setIsRealistic((current) => !current)} style={styles.headerAction}><MaterialIcons name={isRealistic ? "map" : "satellite"} size={22} color="#FFFFFF" /></Pressable>
          {isAdmin ? <Pressable accessibilityRole="button" accessibilityLabel="Crear evento" onPress={() => router.push("/admin/evento" as never)} style={styles.createButton}><MaterialIcons name="add" size={26} color="#FFFFFF" /></Pressable> : null}
        </View></View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>{VENUE_CATEGORIES.map((item) => <Pressable key={item} onPress={() => setCategory(item)} accessibilityRole="button" accessibilityState={{ selected: category === item }} style={[styles.filterChip, category === item && styles.filterChipActive]}><Text style={[styles.filterText, category === item && styles.filterTextActive]}>{VENUE_CATEGORY_LABELS[item]}</Text></Pressable>)}</ScrollView>
        <View {...refreshPanResponder.panHandlers} style={styles.refreshGesture}><View style={styles.refreshHandle} />{isRefreshing ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}</View>
      </View>
      {friendBrindisCount > 0 ? <View pointerEvents="none" style={[styles.liveChip, { top: insets.top + 150 }]}><View style={[styles.liveDot, { backgroundColor: colors.success }]} /><Text style={styles.liveChipText}>{statusText}</Text></View> : null}
      {venuesError ? <View pointerEvents="box-none" style={[styles.venuesError, { top: insets.top + 160 }]}><Text style={styles.venuesErrorText}>{venuesError}</Text><Pressable onPress={() => void refreshMap()} accessibilityRole="button" accessibilityLabel="Reintentar cargar locales" style={styles.venuesRetry}><Text style={styles.venuesRetryText}>Reintentar</Text></Pressable></View> : null}

      {mapStalled && !mapLoaded && !venuesError ? <View pointerEvents="none" style={[styles.venuesError, { top: insets.top + 196 }]}><Text style={styles.venuesErrorText}>Google Maps no está cargando el fondo del mapa. Revisa tu conexión.</Text></View> : null}

      {/* Una sola columna: los controles quedan siempre por encima de la tarjeta o del carrusel, sin taparse. */}
      <View pointerEvents="box-none" style={styles.bottomStack}>
      {!coordinates ? (
        <View style={styles.permissionCard}>
          <IconSymbol name="location.fill" size={30} color={colors.primary} />
          <Text style={styles.permissionTitle}>Activa tu mapa en vivo</Text>
          <Text style={styles.permissionBody}>{errorMessage ?? "Permite la ubicación para centrar el mapa y mostrar distancias."}</Text>
          <Pressable
            onPress={() => {
              if (permission === Location.PermissionStatus.DENIED || servicesEnabled === false) void Linking.openSettings();
              else void startTracking(true);
            }}
            style={styles.permissionButton}
          >
            <Text style={styles.permissionButtonText}>{permission === Location.PermissionStatus.DENIED || servicesEnabled === false ? "Abrir ajustes" : "Permitir ubicación"}</Text>
          </Pressable>
        </View>
      ) : (
        <View pointerEvents="box-none" style={[styles.controls]}>
          <Pressable accessibilityRole="button" accessibilityLabel={is3D ? "Cambiar a vista 2D" : "Cambiar a vista 3D"} onPress={() => { const next = !is3D; setIs3D(next); if (coordinates) void mapRef.current?.animateCamera(cameraFor(coordinates, next), { duration: 420 }); }} style={styles.floatingButton}><Text style={styles.controlText}>{is3D ? "3D" : "2D"}</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Centrar mapa en mi ubicación" onPress={() => { if (coordinates) void mapRef.current?.animateCamera(cameraFor(coordinates, is3D), { duration: 420 }); else void startTracking(true); }} style={styles.floatingButton}>{isRefreshing ? <ActivityIndicator color="#FFFFFF" /> : <IconSymbol name="location.fill" size={25} color="#FFFFFF" />}</Pressable>
        </View>
      )}
      {selectedVenue ? <Pressable onPress={openVenueProfile} accessibilityRole="button" accessibilityLabel={`Abrir perfil de ${selectedVenue.name}`} style={[styles.previewCard, { backgroundColor: colors.surface }]}>
        {selectedVenue.admin_photo_url ? <ExpoImage source={{ uri: selectedVenue.admin_photo_url }} cachePolicy="memory-disk" contentFit="cover" style={styles.previewImage} /> : <View style={[styles.previewImage, styles.previewPlaceholder, { backgroundColor: venueColor(selectedVenue.category) }]}><MaterialIcons name="place" size={34} color="#FFFFFF" /></View>}
        <View style={styles.previewContent}><View style={styles.previewTitleRow}><Text numberOfLines={1} style={[styles.previewTitle, { color: colors.foreground }]}>{selectedVenue.name}</Text><Pressable onPress={(event) => { event.stopPropagation(); dismissVenuePreview(); }} accessibilityRole="button" accessibilityLabel="Cerrar vista previa" hitSlop={8}><MaterialIcons name="close" size={20} color={colors.muted} /></Pressable></View><Text style={[styles.previewMeta, { color: colors.muted }]}>{venueStatusLabel(selectedVenue.status)} · {distanceLabel}</Text><Text style={[styles.previewMeta, { color: colors.muted }]}>{selectedVenue.rating != null ? `★ ${selectedVenue.rating.toFixed(1)}` : "Sin calificación"}{selectedVenue.opening_hours ? ` · ${selectedVenue.opening_hours}` : ""}</Text>{selectedVenue.active_promotion ? <View style={styles.promoBadge}><Text style={styles.promoText}>{selectedVenue.active_promotion}</Text></View> : null}<Text style={[styles.openHint, { color: colors.primary }]}>Ver perfil del local →</Text></View>
      </Pressable> : null}
      {selectedFriend ? (
        <View accessibilityRole="summary" accessibilityLabel={`Brindis activo de ${selectedFriend.name}`} style={[styles.previewCard, { backgroundColor: colors.surface }]}>
          <Pressable
            onPress={() => {
              if (selectedFriend.userId === user?.id) return;
              router.push({ pathname: "/profile/[id]", params: { id: selectedFriend.userId } });
            }}
            accessibilityRole="button"
            accessibilityLabel={selectedFriend.userId === user?.id ? "Tu foto de perfil" : `Ver perfil de ${selectedFriend.name}`}
            disabled={selectedFriend.userId === user?.id}
            style={styles.previewAvatarTap}
          >
            <MapProfileAvatar userId={selectedFriend.userId} selfUserId={user?.id ?? null} name={selectedFriend.name} size={106} radius={17} backgroundColor={`${colors.primary}18`} accentColor={colors.primary} />
            {showPublicProfileBadge ? (
              <View style={styles.publicProfileBadge} pointerEvents="none">
                <Text style={styles.publicProfileBadgeText}>Perfil público</Text>
              </View>
            ) : null}
          </Pressable>
          <View style={styles.previewContent}>
            <View style={styles.previewTitleRow}>
              <Text numberOfLines={1} style={[styles.previewTitle, { color: colors.foreground }]}>{selectedFriend.name}</Text>
              <Pressable onPress={() => setSelectedFriend(null)} accessibilityRole="button" accessibilityLabel="Cerrar brindis seleccionado" hitSlop={8}>
                <MaterialIcons name="close" size={20} color={colors.muted} />
              </Pressable>
            </View>
            <Text style={[styles.previewMeta, { color: colors.muted }]}>Brindis activo · {selectedFriend.venueName}</Text>
            <Text style={[styles.openHint, { color: colors.primary }]}>Activo desde {new Date(selectedFriend.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</Text>
            {selectedFriend.userId !== user?.id ? (
              <Text style={[styles.openHint, { color: colors.primary, marginTop: 4 }]}>Toca la foto para ver el perfil</Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {!selectedVenue && !selectedFriend && visibleEvents.length ? (
        <MapEventCarousel
          events={visibleEvents}
          from={coordinates}
          onOpen={(event) => handleVenueMarkerPress(event.venue)}
          onEdit={isAdmin ? (event) => router.push({ pathname: "/admin/evento", params: { id: event.id } } as never) : undefined}
        />
      ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  headerWrap: { position: "absolute", top: 0, left: 0, right: 0, backgroundColor: "rgba(8, 10, 15, 0.94)", paddingBottom: 10 },
  header: { minHeight: 76, paddingHorizontal: 18, paddingBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerTitle: { color: "#FFFFFF", fontSize: 27, fontWeight: "800", letterSpacing: -0.5 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  createButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FC4C02", alignItems: "center", justifyContent: "center" },
  headerAction: { width: 44, height: 44, borderRadius: 14, backgroundColor: "#FFFFFF14", alignItems: "center", justifyContent: "center" },
  filterRow: { paddingHorizontal: 16, gap: 8 },
  filterChip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: "#FFFFFF20", justifyContent: "center", backgroundColor: "#FFFFFF08" },
  filterChipActive: { backgroundColor: "#FC4C02", borderColor: "#FC4C02" },
  filterText: { color: "#D1D5DB", fontWeight: "800", fontSize: 12 },
  filterTextActive: { color: "#FFFFFF" },
  refreshGesture: { height: 24, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8 },
  refreshHandle: { width: 34, height: 4, borderRadius: 2, backgroundColor: "#FFFFFF55" },
  liveChip: { position: "absolute", left: 16, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: "#FFFFFF22", backgroundColor: "rgba(3, 8, 18, 0.88)" },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveChipText: { color: "#F7FBFF", fontSize: 12, fontWeight: "700" },
  venuesError: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, borderWidth: 1, borderColor: "#FFB4A0", backgroundColor: "rgba(45, 12, 8, 0.94)" },
  venuesErrorText: { flex: 1, color: "#FFF7F5", fontSize: 12, fontWeight: "700" },
  venuesRetry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  venuesRetryText: { color: "#FFB39B", fontSize: 12, fontWeight: "900" },
  pinHitbox: { width: 64, height: 54, alignItems: "center", justifyContent: "flex-start" },
  pinWrap: { width: 46, height: 54, alignItems: "center" },
  venuePin: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: "#FFFFFF", shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 5, shadowOffset: { width: 0, height: 3 }, elevation: 7 },
  pinTail: { width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 11, borderLeftColor: "transparent", borderRightColor: "transparent" },
  beerMarker: { width: 38, height: 58, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.55, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 7 },
  friendPin: { width: 58, height: 66, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.55, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 8 },
  friendNameTag: { marginTop: 2, maxWidth: 72, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, backgroundColor: "rgba(3, 8, 18, 0.88)", borderWidth: 1, borderColor: "#FFFFFF22" },
  friendNameTagText: { color: "#F7FBFF", fontSize: 10, fontWeight: "800", textAlign: "center" },
  friendPreviewIcon: { width: 106, height: 106, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  starMarker: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  starMarkerRank: { position: "absolute", color: "#07111F", fontSize: 11, fontWeight: "900", top: 16 },
  hotZoneLabel: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, backgroundColor: "rgba(3, 8, 18, 0.92)", borderWidth: 1, borderColor: "rgba(248, 113, 113, 0.65)" },
  hotZoneLabelText: { color: "#FFF7F7", fontSize: 13, fontWeight: "900" },
  previewCard: { marginHorizontal: 16, minHeight: 126, borderRadius: 24, padding: 10, flexDirection: "row", gap: 12, shadowColor: "#000", shadowOpacity: 0.24, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 9 },
  previewAvatarTap: { position: "relative", width: 106, height: 106 },
  publicProfileBadge: { position: "absolute", left: 4, bottom: 4, maxWidth: 98, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 8, backgroundColor: "rgba(3, 8, 18, 0.88)", borderWidth: 1, borderColor: "rgba(252, 76, 2, 0.55)" },
  publicProfileBadgeText: { color: "#FFD8C2", fontSize: 9, fontWeight: "800", letterSpacing: 0.2 },
  previewImage: { width: 106, height: 106, borderRadius: 17 },
  previewPlaceholder: { alignItems: "center", justifyContent: "center" },
  previewContent: { flex: 1, paddingVertical: 3 },
  previewTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  previewTitle: { flex: 1, fontSize: 18, fontWeight: "900" },
  previewMeta: { marginTop: 5, fontSize: 12, fontWeight: "600" },
  promoBadge: { alignSelf: "flex-start", marginTop: 7, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: "#FC4C0220" },
  promoText: { color: "#FC4C02", fontSize: 11, fontWeight: "900" },
  openHint: { marginTop: 8, fontSize: 12, fontWeight: "900" },
  bottomStack: { position: "absolute", left: 0, right: 0, bottom: 14, gap: 12 },
  controls: { alignSelf: "flex-end", marginRight: 18, gap: 12 },
  floatingButton: { width: 54, height: 54, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0, 0, 0, 0.92)", borderWidth: 1, borderColor: "#FFFFFF1C", elevation: 6 },
  controlText: { color: "#F7FBFF", fontSize: 14, fontWeight: "900" },
  permissionCard: { marginHorizontal: 18, alignItems: "center", borderRadius: 24, borderWidth: 1, borderColor: "#FFFFFF1C", padding: 22, backgroundColor: "rgba(5, 10, 20, 0.96)" },
  permissionTitle: { marginTop: 12, color: "#F7FBFF", fontSize: 19, fontWeight: "800" },
  permissionBody: { marginTop: 8, color: "#A9B8C8", fontSize: 13, lineHeight: 19, textAlign: "center" },
  permissionButton: { width: "100%", marginTop: 18, minHeight: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#FC4C02" },
  permissionButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
});
