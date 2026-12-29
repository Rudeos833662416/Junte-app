import Ionicons from "@expo/vector-icons/Ionicons";
import { useState, type ComponentProps } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Button, Chip, IconButton, Sheet } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { formatClock, monthGrid, quickDates, startOfDay, withDay, withTime } from "@/lib/juntes/model";

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5);
const isSameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();
const twoDigits = (value: number) => String(value).padStart(2, "0");

type PickerProps = { value: Date; onChange: (value: Date) => void };

/** Fecha y hora en JavaScript puro: no añade ninguna librería nativa. */
export function DateTimeField({ value, onChange }: PickerProps) {
  const colors = useColors();
  const [open, setOpen] = useState<"date" | "time" | null>(null);
  const close = () => setOpen(null);
  const isPast = value.getTime() <= Date.now();

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {quickDates().map(({ label, date }) => <Chip key={label} label={label} selected={isSameDay(date, value)} onPress={() => onChange(withDay(value, date))} />)}
      </View>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <ValueButton flex={3} icon="calendar" title="Fecha" text={value.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" })} onPress={() => setOpen("date")} />
        <ValueButton flex={2} icon="time" title="Hora" text={formatClock(value)} onPress={() => setOpen("time")} />
      </View>
      {isPast ? <Text style={{ fontSize: 13, color: colors.error }}>Esa hora ya pasó. Elige una futura.</Text> : null}

      <Sheet visible={open === "date"} title="Elige la fecha" onClose={close}>
        <Calendar value={value} onChange={(next) => { onChange(next); close(); }} />
      </Sheet>
      <Sheet visible={open === "time"} title="Elige la hora" onClose={close}>
        <ScrollView showsVerticalScrollIndicator={false} style={{ flexShrink: 1 }}>
          <Clock value={value} onChange={onChange} />
        </ScrollView>
        <View style={{ paddingTop: 14 }}>
          <Button label="Listo" onPress={close} />
        </View>
      </Sheet>
    </View>
  );
}

function ValueButton({ flex, icon, title, text, onPress }: { flex: number; icon: ComponentProps<typeof Ionicons>["name"]; title: string; text: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}: ${text}. Cambiar`} style={({ pressed }) => ({ flex, minHeight: 60, justifyContent: "center", gap: 3, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <Ionicons name={icon} size={13} color={colors.muted} />
        <Text style={{ fontSize: 12, color: colors.muted }}>{title}</Text>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 16, fontWeight: "800", color: colors.foreground }}>{text}</Text>
    </Pressable>
  );
}

function Calendar({ value, onChange }: PickerProps) {
  const colors = useColors();
  const [month, setMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  const today = startOfDay(new Date());
  const moveMonth = (step: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + step, 1));

  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {month > today ? <IconButton icon="chevron-back" label="Mes anterior" onPress={() => moveMonth(-1)} /> : <View style={{ width: 44 }} />}
        <Text style={{ flex: 1, textAlign: "center", fontSize: 16, fontWeight: "800", color: colors.foreground }}>{month.toLocaleDateString("es", { month: "long", year: "numeric" })}</Text>
        <IconButton icon="chevron-forward" label="Mes siguiente" onPress={() => moveMonth(1)} />
      </View>
      <View style={{ flexDirection: "row", paddingVertical: 6 }}>
        {["L", "M", "X", "J", "V", "S", "D"].map((day) => <Text key={day} style={{ flex: 1, textAlign: "center", fontSize: 12, fontWeight: "700", color: colors.muted }}>{day}</Text>)}
      </View>
      {monthGrid(month.getFullYear(), month.getMonth()).map((week, index) => (
        <View key={index} style={{ flexDirection: "row" }}>
          {week.map((day, position) => {
            if (!day) return <View key={position} style={{ flex: 1 }} />;
            const date = new Date(month.getFullYear(), month.getMonth(), day);
            const past = date < today;
            const selected = isSameDay(date, value);
            const isToday = isSameDay(date, today);
            return (
              <Pressable key={position} disabled={past} onPress={() => onChange(withDay(value, date))} accessibilityRole="button" accessibilityState={{ selected, disabled: past }} accessibilityLabel={date.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" })} style={{ flex: 1, height: 46, alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: isToday && !selected ? 1.5 : 0, borderColor: colors.primary, backgroundColor: selected ? colors.primary : "transparent" }}>
                  <Text style={{ fontSize: 15, fontWeight: selected || isToday ? "800" : "500", color: selected ? colors.onPrimary : colors.foreground, opacity: past ? 0.3 : 1 }}>{day}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function Clock({ value, onChange }: PickerProps) {
  const colors = useColors();
  const pm = value.getHours() >= 12;
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityLiveRegion="polite" style={{ textAlign: "center", fontSize: 34, fontWeight: "800", color: colors.foreground }}>{formatClock(value)}</Text>
      <View style={{ flexDirection: "row" }}>
        <Tile wide label="a. m." selected={!pm} onPress={() => onChange(withTime(value, { pm: false }))} />
        <Tile wide label="p. m." selected={pm} onPress={() => onChange(withTime(value, { pm: true }))} />
      </View>
      <Text style={{ marginTop: 6, fontSize: 13, fontWeight: "700", color: colors.muted }}>Hora</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {HOURS.map((hour) => <Tile key={hour} label={String(hour)} accessibilityLabel={`${hour} horas`} selected={hour % 12 === value.getHours() % 12} onPress={() => onChange(withTime(value, { hour }))} />)}
      </View>
      <Text style={{ marginTop: 6, fontSize: 13, fontWeight: "700", color: colors.muted }}>Minutos</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {MINUTES.map((minute) => <Tile key={minute} label={twoDigits(minute)} accessibilityLabel={`${minute} minutos`} selected={minute === value.getMinutes()} onPress={() => onChange(withTime(value, { minute }))} />)}
      </View>
    </View>
  );
}

function Tile({ label, accessibilityLabel, selected, wide = false, onPress }: { label: string; accessibilityLabel?: string; selected: boolean; wide?: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <View style={{ width: wide ? "50%" : "16.66%", padding: 3 }}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected }} style={({ pressed }) => ({ height: 46, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.background, opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: selected ? colors.onPrimary : colors.foreground }}>{label}</Text>
      </Pressable>
    </View>
  );
}
