import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, Text, useWindowDimensions, View } from "react-native";
import { FormScrollView } from "@/components/form-scroll-view";
import { FormTextInput } from "@/components/form-text-input";
import { DateTimeField } from "@/components/juntes/date-time-field";
import { Section } from "@/components/juntes/junte-form";
import { Button, Chip, Empty, IconButton, Sheet, useInputStyle } from "@/components/juntes/ui";
import { MapEventCard } from "@/components/map-event-carousel";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { newClientMessageId } from "@/lib/chat-message-model";
import type { MapEvent } from "@/lib/map-events";
import { deleteMapEvent, fetchEventVenues, fetchMapEvent, saveMapEvent } from "@/lib/map-events-api";
import type { MapVenue } from "@/lib/map-venues";
import { mapSupabaseErrorToUserMessage } from "@/lib/network-state";
import { matchesSearch } from "@/lib/text-search";

const HOUR_MS = 3_600_000;
const DURATIONS = [2, 3, 4, 6, 8];

function defaultStart() {
  const date = new Date();
  date.setHours(20, 0, 0, 0);
  if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  return date;
}

/** Crear un evento del carrusel del mapa o, con `?id=`, editarlo. Solo administradores. */
export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const colors = useColors();
  const router = useRouter();
  const { user } = useAuth({ autoFetch: true });
  const isAdmin = useIsAdmin(user?.id);
  const [previous, setPrevious] = useState<MapEvent | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!id) return;
    let disposed = false;
    fetchMapEvent(id).then((event) => {
      if (disposed) return;
      if (event) setPrevious(event);
      else setFailed(true);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
    };
  }, [id]);

  return (
    <ScreenContainer className="px-4 pt-2" edges={["top", "bottom", "left", "right"]}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <IconButton icon="chevron-back" label="Volver" color={colors.primary} onPress={() => router.back()} />
        <Text style={{ fontSize: 22, fontWeight: "800", color: colors.foreground }}>{id ? "Editar evento" : "Crear evento"}</Text>
      </View>
      {isAdmin === false ? <Empty emoji="🔒" title="Solo administradores" body="Tu cuenta no puede crear eventos." />
        : failed ? <Empty emoji="📭" title="No se encontró el evento" body="Puede que ya se haya eliminado o que no tengas conexión." />
          : isAdmin === null || (id && !previous) ? <ActivityIndicator color={colors.primary} style={{ flex: 1 }} />
            : <EventForm previous={previous} />}
    </ScreenContainer>
  );
}

function EventForm({ previous }: { previous: MapEvent | null }) {
  const colors = useColors();
  const input = useInputStyle();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [newId] = useState(newClientMessageId);
  const [title, setTitle] = useState(previous?.title ?? "");
  const [imageUri, setImageUri] = useState(previous?.imageUrl ?? null);
  const [venue, setVenue] = useState<MapVenue | null>(previous?.venue ?? null);
  const [startsAt, setStartsAt] = useState(() => (previous ? new Date(previous.startsAt) : defaultStart()));
  const [hours, setHours] = useState(() => (previous ? (Date.parse(previous.endsAt) - Date.parse(previous.startsAt)) / HOUR_MS : 4));
  const [choosingVenue, setChoosingVenue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const endsAt = new Date(startsAt.getTime() + hours * HOUR_MS);

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [4, 3], quality: 0.9 });
    if (!result.canceled && result.assets[0]) setImageUri(result.assets[0].uri);
  };

  const save = async () => {
    if (busy) return;
    if (!title.trim()) return setProblem("Ponle un título al evento.");
    if (!venue) return setProblem("Elige el local donde será.");
    if (endsAt.getTime() <= Date.now()) return setProblem("El evento ya habría terminado. Elige otra fecha u hora.");
    setProblem(null);
    setBusy(true);
    try {
      await saveMapEvent({ id: previous?.id ?? newId, title, venueId: venue.id, startsAt, endsAt, imageUri }, previous);
      router.back();
    } catch (error) {
      Alert.alert("No se guardó el evento", mapSupabaseErrorToUserMessage(error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!previous || busy) return;
    Alert.alert("¿Eliminar el evento?", "Dejará de verse en el mapa para todos.", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          deleteMapEvent(previous).then(() => router.back()).catch((error) => {
            setBusy(false);
            Alert.alert("No se eliminó", mapSupabaseErrorToUserMessage(error).message);
          });
        },
      },
    ]);
  };

  return (
    <>
      <FormScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <Section icon="image-outline" title="Foto y título">
          <Pressable onPress={() => void pickImage()} accessibilityRole="button" accessibilityLabel={imageUri ? "Cambiar foto" : "Elegir foto"} style={({ pressed }) => ({ height: 170, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: imageUri ? 0 : 1.5, borderStyle: "dashed", borderColor: colors.border, backgroundColor: colors.background, opacity: pressed ? 0.75 : 1 })}>
            {imageUri ? <Image source={{ uri: imageUri }} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" /> : (
              <>
                <Ionicons name="camera-outline" size={30} color={colors.primary} />
                <Text style={{ fontWeight: "700", color: colors.foreground }}>Elegir foto</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>Sin foto se usa la del local</Text>
              </>
            )}
          </Pressable>
          <FormTextInput last value={title} onChangeText={setTitle} maxLength={80} placeholder="Ej.: Concierto en vivo" placeholderTextColor={colors.muted} accessibilityLabel="Título del evento" style={input} />
        </Section>

        <Section icon="location-outline" title="Local">
          <Pressable onPress={() => setChoosingVenue(true)} accessibilityRole="button" accessibilityLabel={venue ? `Local: ${venue.name}. Cambiar` : "Elegir local"} style={({ pressed }) => [input, { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 8, opacity: pressed ? 0.7 : 1 }]}>
            <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, fontWeight: venue ? "700" : "400", color: venue ? colors.foreground : colors.muted }}>{venue?.name ?? "Elige un local del mapa"}</Text>
            <Ionicons name="chevron-down" size={18} color={colors.muted} />
          </Pressable>
        </Section>

        <Section icon="calendar-outline" title="Fecha y duración">
          <DateTimeField value={startsAt} onChange={setStartsAt} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {DURATIONS.map((value) => <Chip key={value} label={`${value} h`} accessibilityLabel={`Dura ${value} horas`} selected={value === hours} onPress={() => setHours(value)} />)}
          </View>
          <Text style={{ fontSize: 13, color: colors.muted }}>Al terminar desaparece solo del mapa.</Text>
        </Section>

        {venue ? (
          <Section icon="eye-outline" title="Así se verá en el mapa">
            <MapEventCard event={{ title: title.trim() || "Título del evento", imageUrl: imageUri, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), venue }} from={null} width={Math.min(340, width - 62)} />
          </Section>
        ) : null}
        {previous ? <View style={{ marginTop: 14 }}><Button secondary icon="trash-outline" label="Eliminar evento" disabled={busy} onPress={remove} /></View> : null}
      </FormScrollView>
      {problem ? <Text accessibilityRole="alert" style={{ paddingVertical: 8, fontWeight: "700", color: colors.error }}>{problem}</Text> : null}
      <View style={{ paddingVertical: 10 }}>
        <Button label={previous ? "Guardar cambios" : "Publicar evento"} busy={busy} onPress={() => void save()} />
      </View>
      <VenueSheet visible={choosingVenue} selectedId={venue?.id} onClose={() => setChoosingVenue(false)} onSelect={(next) => { setVenue(next); setChoosingVenue(false); }} />
    </>
  );
}

function VenueSheet({ visible, selectedId, onClose, onSelect }: { visible: boolean; selectedId?: number; onClose: () => void; onSelect: (venue: MapVenue) => void }) {
  const colors = useColors();
  const input = useInputStyle();
  const router = useRouter();
  const [venues, setVenues] = useState<MapVenue[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    fetchEventVenues().then((list) => {
      if (disposed) return;
      setVenues(list);
      setFailed(false);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
    };
  }, [visible]);

  return (
    <Sheet visible={visible} title="Elige el local" onClose={onClose}>
      <FormTextInput last value={query} onChangeText={setQuery} placeholder="Buscar local" placeholderTextColor={colors.muted} accessibilityLabel="Buscar local" style={input} />
      {venues ? (
        <FlatList
          data={venues.filter((venue) => matchesSearch(venue.name, query))}
          keyExtractor={(venue) => String(venue.id)}
          keyboardShouldPersistTaps="handled"
          style={{ marginTop: 8, flexShrink: 1 }}
          ListEmptyComponent={<Text style={{ paddingVertical: 20, textAlign: "center", color: colors.muted }}>No hay locales con ese nombre.</Text>}
          renderItem={({ item }) => (
            <Pressable onPress={() => onSelect(item)} accessibilityRole="button" accessibilityState={{ selected: item.id === selectedId }} style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 10, opacity: pressed ? 0.6 : 1 })}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "700", color: colors.foreground }}>{item.name}</Text>
                {item.address ? <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>{item.address}</Text> : null}
              </View>
              {item.id === selectedId ? <Ionicons name="checkmark-circle" size={22} color={colors.primary} /> : null}
            </Pressable>
          )}
        />
      ) : failed ? <Text style={{ paddingVertical: 20, textAlign: "center", color: colors.muted }}>No se cargaron los locales. Cierra y vuelve a intentarlo.</Text>
        : <ActivityIndicator color={colors.primary} style={{ paddingVertical: 24 }} />}
      <View style={{ paddingTop: 10 }}>
        <Button secondary icon="add" label="Crear un local nuevo" onPress={() => { onClose(); router.push("/admin/venues"); }} />
      </View>
    </Sheet>
  );
}
