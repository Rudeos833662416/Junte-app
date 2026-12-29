import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { FormTextInput } from "@/components/form-text-input";
import { DateTimeField } from "@/components/juntes/date-time-field";
import { useInputStyle } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { searchVenues } from "@/lib/juntes/api";
import { JUNTE_CATEGORIES, type JunteForm } from "@/lib/juntes/model";

export function Section({ icon, title, children }: { icon: ComponentProps<typeof Ionicons>["name"]; title: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ marginTop: 14, gap: 12, padding: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Ionicons name={icon} size={19} color={colors.primary} />
        <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: "800", color: colors.foreground }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

export function ToggleRow({ title, body, value, onChange }: { title: string; body: string; value: boolean; onChange: (value: boolean) => void }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: colors.foreground }}>{title}</Text>
        <Text style={{ fontSize: 13, color: colors.muted }}>{body}</Text>
      </View>
      <Switch accessibilityLabel={title} value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
    </View>
  );
}

export function JunteFormFields({ form, onChange }: { form: JunteForm; onChange: (patch: Partial<JunteForm>) => void }) {
  const colors = useColors();
  const input = useInputStyle();
  const [venues, setVenues] = useState<{ query: string; items: { id: number; name: string; address: string | null }[] }>({ query: "", items: [] });
  const query = form.venueId ? "" : form.place.trim();

  useEffect(() => {
    if (query.length < 2) return;
    let disposed = false;
    const timer = setTimeout(() => {
      void searchVenues(query).then((items) => {
        if (!disposed) setVenues({ query, items });
      }).catch(() => undefined);
    }, 300);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <View>
      <Section icon="sparkles-outline" title="¿Cuál es el plan?">
        <FormTextInput value={form.name} onChangeText={(name) => onChange({ name })} maxLength={60} placeholder="Ej.: Cumple de Andrea" placeholderTextColor={colors.muted} accessibilityLabel="Nombre del junte" style={input} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4, rowGap: 8 }}>
          {JUNTE_CATEGORIES.map((category) => {
            const selected = form.category === category.id;
            return (
              <View key={category.id} style={{ width: "25%", paddingHorizontal: 4 }}>
                <Pressable onPress={() => onChange({ category: category.id })} accessibilityRole="button" accessibilityLabel={category.label} accessibilityState={{ selected }} style={({ pressed }) => ({ minHeight: 68, alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 2, borderRadius: 14, borderWidth: 1.5, borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? `${colors.primary}1A` : colors.background, opacity: pressed ? 0.7 : 1 })}>
                  <Text style={{ fontSize: 22 }}>{category.emoji}</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 12, fontWeight: "700", color: selected ? colors.primary : colors.foreground }}>{category.label}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      </Section>

      <Section icon="calendar-outline" title="¿Cuándo?">
        <DateTimeField value={form.startsAt} onChange={(startsAt) => onChange({ startsAt })} />
      </Section>

      <Section icon="location-outline" title="¿Dónde?">
        <FormTextInput last value={form.place} onChangeText={(place) => onChange({ place, venueId: null })} maxLength={120} placeholder="Opcional: escribe un lugar o busca un local" placeholderTextColor={colors.muted} accessibilityLabel="Lugar" style={input} />
        {venues.query === query && query && venues.items.length ? (
          <View>
            {venues.items.map((venue) => (
              <Pressable key={venue.id} onPress={() => onChange({ place: venue.name, venueId: venue.id })} accessibilityRole="button" style={{ minHeight: 48, justifyContent: "center", borderTopWidth: 1, borderTopColor: colors.border }}>
                <Text style={{ fontWeight: "700", color: colors.foreground }}>📍 {venue.name}</Text>
                {venue.address ? <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>{venue.address}</Text> : null}
              </Pressable>
            ))}
          </View>
        ) : null}
      </Section>
    </View>
  );
}
