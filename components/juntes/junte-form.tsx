import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { FormTextInput } from "@/components/form-text-input";
import { DateTimeField } from "@/components/juntes/date-time-field";
import { Chip, useInputStyle } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { searchVenues } from "@/lib/juntes/api";
import { JUNTE_CATEGORIES, type JunteForm } from "@/lib/juntes/model";

export function Label({ children }: { children: ReactNode }) {
  const colors = useColors();
  return <Text style={{ marginTop: 18, marginBottom: 8, fontSize: 14, fontWeight: "800", color: colors.foreground }}>{children}</Text>;
}

export function ToggleRow({ title, body, value, onChange }: { title: string; body: string; value: boolean; onChange: (value: boolean) => void }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, marginTop: 10 }}>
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
      <Label>Nombre</Label>
      <FormTextInput value={form.name} onChangeText={(name) => onChange({ name })} maxLength={60} placeholder="Cumple de Andrea" placeholderTextColor={colors.muted} accessibilityLabel="Nombre del junte" style={input} />
      <Label>Categoría</Label>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {JUNTE_CATEGORIES.map((category) => <Chip key={category.id} label={`${category.emoji} ${category.label}`} selected={form.category === category.id} onPress={() => onChange({ category: category.id })} />)}
      </View>
      <Label>Fecha y hora</Label>
      <DateTimeField value={form.startsAt} onChange={(startsAt) => onChange({ startsAt })} />
      <Label>Lugar</Label>
      <FormTextInput last value={form.place} onChangeText={(place) => onChange({ place, venueId: null })} maxLength={120} placeholder="Escribe un lugar o busca un local" placeholderTextColor={colors.muted} accessibilityLabel="Lugar" style={input} />
      {venues.query === query && query ? venues.items.map((venue) => (
        <Pressable key={venue.id} onPress={() => onChange({ place: venue.name, venueId: venue.id })} accessibilityRole="button" style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <Text style={{ fontWeight: "700", color: colors.foreground }}>📍 {venue.name}</Text>
          {venue.address ? <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>{venue.address}</Text> : null}
        </Pressable>
      )) : null}
      <ToggleRow title="Recordatorios" body="Aviso al grupo 1 día antes y el mismo día" value={form.reminders} onChange={(reminders) => onChange({ reminders })} />
    </View>
  );
}
