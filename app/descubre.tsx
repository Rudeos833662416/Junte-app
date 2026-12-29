import Ionicons from "@expo/vector-icons/Ionicons";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Linking, Pressable, Text, View } from "react-native";
import { Avatar, Button, Empty, IconButton } from "@/components/juntes/ui";
import { ScreenContainer } from "@/components/screen-container";
import { useColors } from "@/hooks/use-colors";
import { supabase } from "@/lib/supabase";

type NearbyProfile = { id: string; name: string | null; avatar_url: string | null; distance_km: number };

const RADIUS_KM = 5;

/** Menú → Descubre: personas con perfil público y visibles en Radar Junte. */
export default function DiscoverScreen() {
  const colors = useColors();
  const router = useRouter();
  const [people, setPeople] = useState<NearbyProfile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [needsSettings, setNeedsSettings] = useState(false);

  const search = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setNeedsSettings(false);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== Location.PermissionStatus.GRANTED) {
        setNeedsSettings(!permission.canAskAgain);
        setProblem("Permite la ubicación para descubrir personas cercanas.");
        return;
      }
      if (!(await Location.hasServicesEnabledAsync())) {
        setProblem("Activa la ubicación del teléfono e inténtalo de nuevo.");
        return;
      }
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { data, error } = await supabase.rpc("find_nearby_profiles", { p_lat: coords.latitude, p_lng: coords.longitude, p_radius_km: RADIUS_KM });
      if (error) throw error;
      setPeople((data ?? []) as unknown as NearbyProfile[]);
    } catch {
      setProblem("No se pudieron buscar personas cercanas. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer className="px-4 pt-2" edges={["top", "bottom", "left", "right"]}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <IconButton icon="chevron-back" label="Volver" color={colors.primary} onPress={() => router.back()} />
        <Text style={{ fontSize: 22, fontWeight: "800", color: colors.foreground }}>Descubre</Text>
      </View>
      <FlatList
        data={people ?? []}
        keyExtractor={(person) => person.id}
        contentContainerStyle={{ flexGrow: 1, paddingVertical: 12 }}
        ListEmptyComponent={people
          ? <Empty emoji="🔎" title="Nadie cerca por ahora" body={`No hay personas visibles a menos de ${RADIUS_KM} km. Vuelve a intentarlo más tarde.`} />
          : <Empty emoji="🌎" title="Conoce gente cerca de ti" body="Aparecen personas con perfil público que eligieron ser visibles en Radar Junte. Nunca se muestra una ubicación exacta." />}
        renderItem={({ item }) => {
          const name = item.name?.trim() || "Usuario";
          return (
            <Pressable onPress={() => router.push(`/profile/${item.id}`)} accessibilityRole="button" accessibilityLabel={`Ver perfil de ${name}, a ${item.distance_km.toFixed(1)} kilómetros`} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 68, marginBottom: 10, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 })}>
              <Avatar name={name} uri={item.avatar_url} size={44} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "700", color: colors.foreground }}>{name}</Text>
                <Text style={{ fontSize: 13, color: colors.muted }}>A {item.distance_km.toFixed(1)} km</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          );
        }}
      />
      {problem ? <Text accessibilityRole="alert" style={{ paddingVertical: 8, textAlign: "center", color: colors.error }}>{problem}</Text> : null}
      <View style={{ gap: 8, paddingVertical: 10 }}>
        {needsSettings ? <Button label="Abrir ajustes" secondary onPress={() => void Linking.openSettings()} /> : null}
        <Button label={people ? "Buscar de nuevo" : "Descubrir cerca"} icon="location" busy={busy} onPress={() => void search()} />
      </View>
    </ScreenContainer>
  );
}
