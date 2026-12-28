import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Chip, IconButton } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { monthGrid, startOfDay } from "@/lib/juntes/model";

const HOURS = Array.from({ length: 24 }, (_, index) => (index + 6) % 24);
const MINUTES = [0, 15, 30, 45];
const hourLabel = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "a. m." : "p. m."}`;
const isSameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();

/** Calendario y hora en JavaScript puro: no añade ninguna librería nativa. */
export function DateTimeField({ value, onChange }: { value: Date; onChange: (value: Date) => void }) {
  const colors = useColors();
  const [month, setMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  const today = startOfDay(new Date());
  const canGoBack = month > today;
  const setDay = (day: number) => onChange(new Date(month.getFullYear(), month.getMonth(), day, value.getHours(), value.getMinutes()));
  const setTime = (hour: number, minute: number) => onChange(new Date(value.getFullYear(), value.getMonth(), value.getDate(), hour, minute));

  return (
    <View style={{ gap: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 10, backgroundColor: colors.surface }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {canGoBack ? <IconButton icon="chevron-back" label="Mes anterior" onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} /> : <View style={{ width: 44 }} />}
        <Text style={{ flex: 1, textAlign: "center", fontWeight: "800", color: colors.foreground }}>{month.toLocaleDateString("es", { month: "long", year: "numeric" })}</Text>
        <IconButton icon="chevron-forward" label="Mes siguiente" onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} />
      </View>
      <View style={{ flexDirection: "row" }}>
        {["L", "M", "X", "J", "V", "S", "D"].map((day) => <Text key={day} style={{ flex: 1, textAlign: "center", fontSize: 12, color: colors.muted }}>{day}</Text>)}
      </View>
      {monthGrid(month.getFullYear(), month.getMonth()).map((week, index) => (
        <View key={index} style={{ flexDirection: "row" }}>
          {week.map((day, position) => {
            if (!day) return <View key={position} style={{ flex: 1 }} />;
            const date = new Date(month.getFullYear(), month.getMonth(), day);
            const past = date < today;
            const selected = isSameDay(date, value);
            return (
              <Pressable key={position} disabled={past} onPress={() => setDay(day)} accessibilityRole="button" accessibilityState={{ selected, disabled: past }} accessibilityLabel={date.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" })} style={{ flex: 1, height: 42, alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: selected ? colors.primary : "transparent" }}>
                  <Text style={{ fontWeight: selected || isSameDay(date, today) ? "800" : "500", color: selected ? colors.onPrimary : colors.foreground, opacity: past ? 0.3 : 1 }}>{day}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentOffset={{ x: Math.max(0, HOURS.indexOf(value.getHours()) * 88 - 88), y: 0 }} contentContainerStyle={{ gap: 6 }}>
        {HOURS.map((hour) => <Chip key={hour} label={hourLabel(hour)} selected={hour === value.getHours()} onPress={() => setTime(hour, value.getMinutes())} />)}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: 6 }}>
        {MINUTES.map((minute) => <View key={minute} style={{ flex: 1 }}><Chip label={`:${String(minute).padStart(2, "0")}`} accessibilityLabel={`${minute} minutos`} selected={minute === value.getMinutes()} onPress={() => setTime(value.getHours(), minute)} /></View>)}
      </View>
    </View>
  );
}
