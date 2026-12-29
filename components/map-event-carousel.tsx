import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { Image } from "expo-image";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { eventPlace, eventWhen, type MapEvent } from "@/lib/map-events";

const GAP = 12;
const SIDE = 16;

type Coordinates = { latitude: number; longitude: number };

export function MapEventCard({ event, from, width, onPress, onEdit }: { event: Omit<MapEvent, "id">; from: Coordinates | null; width: number; onPress?: () => void; onEdit?: () => void }) {
  const photo = event.imageUrl ?? event.venue.admin_photo_url;
  const place = eventPlace(event.venue, from);
  const when = eventWhen(event);
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" accessibilityLabel={`${event.title}. ${place}. ${when}`} style={({ pressed }) => [styles.card, { width, opacity: pressed ? 0.85 : 1 }]}>
      <View style={styles.photo}>
        {photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" /> : <MaterialIcons name="event" size={32} color="#FC4C02" />}
      </View>
      <View style={styles.info}>
        <Text numberOfLines={2} style={styles.title}>{event.title}</Text>
        <Text numberOfLines={1} style={styles.meta}>{place}</Text>
        <Text numberOfLines={1} style={styles.meta}>{when}</Text>
      </View>
      {onEdit ? (
        <Pressable onPress={onEdit} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Editar ${event.title}`} style={styles.edit}>
          <MaterialIcons name="edit" size={16} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** Tarjetas sobre el mapa: la primera completa y la siguiente asomando. */
export function MapEventCarousel({ events, from, onOpen, onEdit }: { events: MapEvent[]; from: Coordinates | null; onOpen: (event: MapEvent) => void; onEdit?: (event: MapEvent) => void }) {
  const { width: windowWidth } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const width = Math.min(340, Math.round(windowWidth * 0.8));
  const step = width + GAP;
  const active = Math.min(page, events.length - 1);
  return (
    <View>
      <FlatList
        horizontal
        data={events}
        keyExtractor={(event) => event.id}
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        contentContainerStyle={{ paddingHorizontal: SIDE, gap: GAP }}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
          // La última tarjeta no llega al borde izquierdo: el final del recorrido la marca igual.
          const atEnd = contentOffset.x > 0 && contentOffset.x + layoutMeasurement.width >= contentSize.width - 2;
          setPage(atEnd ? events.length - 1 : Math.max(0, Math.round(contentOffset.x / step)));
        }}
        renderItem={({ item }) => <MapEventCard event={item} from={from} width={width} onPress={() => onOpen(item)} onEdit={onEdit ? () => onEdit(item) : undefined} />}
      />
      {events.length > 1 ? (
        <View pointerEvents="none" style={styles.dots}>
          {events.map((event, index) => <View key={event.id} style={[styles.dot, index === active && styles.dotActive]} />)}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { height: 108, flexDirection: "row", gap: 12, padding: 8, borderRadius: 18, borderWidth: 1, borderColor: "#FFFFFF1F", backgroundColor: "#18181B" },
  photo: { width: "46%", borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: "#27272A" },
  info: { flex: 1, justifyContent: "center", gap: 4, paddingRight: 4 },
  title: { color: "#FFFFFF", fontSize: 15, lineHeight: 19, fontWeight: "800" },
  meta: { color: "#A1A1AA", fontSize: 12, fontWeight: "600" },
  edit: { position: "absolute", top: 12, left: 12, width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0, 0, 0, 0.72)" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#71717A" },
  dotActive: { width: 16, backgroundColor: "#FC4C02" },
});
