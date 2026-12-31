import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useState, type ComponentProps } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { Sheet } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import type { Drink } from "@/lib/drinks";
import type { VenueSuggestion } from "@/lib/home-place";
import { formatVenueDistance, type MapVenue } from "@/lib/map-venues";

type Props = {
  drink: Drink;
  /** Local del brindis en curso; undefined si no hay brindis y null si es fuera de un local. */
  toastingAt: { name: string; venue: MapVenue | null } | null | undefined;
  inside: MapVenue | null;
  suggestions: VenueSuggestion[];
};

/**
 * Una sola línea que solo aparece cuando tiene algo cierto que decir: dónde se brinda,
 * en qué local está la persona o qué hay cerca para la bebida elegida.
 */
export function HomePlaceBar({ drink, toastingAt, inside, suggestions }: Props) {
  const colors = useColors();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const goToVenue = (venue: MapVenue) => {
    setOpen(false);
    router.push({ pathname: "/(tabs)/map", params: { focusVenueId: String(venue.id) } });
  };

  if (toastingAt !== undefined) {
    const venue = toastingAt?.venue ?? null;
    return (
      <Bar
        icon="wine"
        lead={toastingAt ? "Brindando en " : ""}
        title={toastingAt?.name ?? "Brindis activo"}
        detail={venue?.active_promotion ?? null}
        onPress={venue ? () => goToVenue(venue) : undefined}
      />
    );
  }
  if (inside) {
    return <Bar icon="location" lead="Estás en " title={inside.name} detail={inside.active_promotion} onPress={() => goToVenue(inside)} />;
  }
  const [first] = suggestions;
  if (!first) return null;
  return (
    <>
      <Bar
        icon="sparkles"
        lead={`${drink.variant} cerca: `}
        title={first.venue.name}
        detail={first.venue.active_promotion ?? formatVenueDistance(first.distanceKm)}
        chevron="chevron-down"
        onPress={() => setOpen(true)}
      />
      <Sheet visible={open} title={`Cerca para tu ${drink.variant}`} onClose={() => setOpen(false)}>
        <FlatList
          data={suggestions}
          keyExtractor={(item) => String(item.venue.id)}
          style={{ flexShrink: 1 }}
          renderItem={({ item }) => (
            <Pressable onPress={() => goToVenue(item.venue)} accessibilityRole="button" accessibilityLabel={`Ver ${item.venue.name} en el mapa`} style={({ pressed }) => ({ minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.6 : 1 })}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "700", color: colors.foreground }}>{item.venue.name}</Text>
                <Text numberOfLines={2} style={{ marginTop: 2, fontSize: 13, color: item.venue.active_promotion ? colors.primary : colors.muted }}>
                  {item.venue.active_promotion ?? item.venue.address ?? item.venue.city ?? "Ver en el mapa"}
                </Text>
              </View>
              <Text style={{ fontSize: 13, color: colors.muted }}>{formatVenueDistance(item.distanceKm)}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          )}
        />
      </Sheet>
    </>
  );
}

function Bar({ icon, lead, title, detail, chevron = "chevron-forward", onPress }: { icon: ComponentProps<typeof Ionicons>["name"]; lead: string; title: string; detail: string | null; chevron?: "chevron-forward" | "chevron-down"; onPress?: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={`${lead}${title}${detail ? `. ${detail}` : ""}`}
      style={({ pressed }) => ({ minHeight: 44, width: "100%", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: `${colors.primary}80`, backgroundColor: colors.surface, opacity: pressed ? 0.75 : 1 })}
    >
      <Ionicons name={icon} size={17} color={colors.primary} />
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, color: colors.foreground }}>
        {lead}
        <Text style={{ fontWeight: "800" }}>{title}</Text>
        {detail ? <Text style={{ color: colors.muted }}>{` · ${detail}`}</Text> : null}
      </Text>
      {onPress ? <Ionicons name={chevron} size={16} color={colors.muted} /> : null}
    </Pressable>
  );
}
