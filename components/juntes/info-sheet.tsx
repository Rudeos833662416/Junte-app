import { useState } from "react";
import { Alert, ScrollView, Switch, Text, View } from "react-native";
import { Avatar, Button, IconButton, Sheet } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { cancelJunte, junteErrorMessage, leaveJunte, removeMember, setMuted } from "@/lib/juntes/api";
import { formatJunteDate, type Junte, type JuntePerson } from "@/lib/juntes/model";

type Props = { visible: boolean; junte: Junte; userId: string; people: JuntePerson[]; onClose: () => void; onEdit: () => void; onChanged: () => void; onLeft: () => void };

export function InfoSheet({ visible, junte, userId, people, onClose, onEdit, onChanged, onLeft }: Props) {
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  const isAdmin = junte.role === "admin";
  const current = people.filter((person) => person.status !== "left");

  const run = async (action: () => Promise<unknown>, done: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      done();
    } catch (error) {
      Alert.alert("No se pudo completar", junteErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const confirm = (title: string, body: string, label: string, action: () => Promise<unknown>, done: () => void) =>
    Alert.alert(title, body, [{ text: "Volver", style: "cancel" }, { text: label, style: "destructive", onPress: () => void run(action, done) }]);

  return (
    <Sheet visible={visible} title={junte.name} onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 6, paddingBottom: 12 }}>
        <Text style={{ color: colors.muted }}>📅 {formatJunteDate(junte.starts_at, junte.time_zone)}</Text>
        {junte.place ? <Text style={{ color: colors.muted }}>📍 {junte.place}</Text> : null}
        <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, fontSize: 15, color: colors.foreground }}>Silenciar mensajes</Text>
          <Switch accessibilityLabel="Silenciar mensajes" disabled={busy} value={junte.muted} onValueChange={(muted) => void run(() => setMuted(junte.id, userId, muted), onChanged)} trackColor={{ true: colors.primary }} />
        </View>
        <Text style={{ marginTop: 4, fontSize: 15, fontWeight: "800", color: colors.foreground }}>Personas</Text>
        {current.map((person) => (
          <View key={person.id} style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Avatar name={person.name} uri={person.avatar_url} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontSize: 15, color: colors.foreground }}>{person.id === userId ? "Tú" : person.name}</Text>
              {person.role === "admin" || person.status === "invited" ? <Text style={{ fontSize: 12, color: colors.muted }}>{person.status === "invited" ? "Invitación pendiente" : "Administra el junte"}</Text> : null}
            </View>
            {isAdmin && person.id !== userId ? <IconButton icon="person-remove-outline" size={20} color={colors.error} label={`Quitar a ${person.name}`} onPress={() => confirm(`¿Quitar a ${person.name}?`, "Dejará de ver el chat y el álbum.", "Quitar", () => removeMember(junte.id, person.id), onChanged)} /> : null}
          </View>
        ))}
        <View style={{ gap: 10, marginTop: 10 }}>
          {isAdmin && junte.status === "active" ? <Button secondary icon="create-outline" label="Editar junte" onPress={onEdit} /> : null}
          {isAdmin && junte.status === "active" ? <Button secondary icon="close-circle-outline" label="Cancelar junte" busy={busy} onPress={() => confirm("¿Cancelar el junte?", "Avisaremos a todo el grupo. El chat y las fotos se conservan.", "Cancelar junte", () => cancelJunte(junte.id), onChanged)} /> : null}
          <Button secondary icon="exit-outline" label="Salir del junte" busy={busy} onPress={() => confirm("¿Salir del junte?", junte.member_count === 1 ? "Eres la única persona: el junte se borrará." : "Dejarás de ver el chat y el álbum.", "Salir", () => leaveJunte(junte.id), onLeft)} />
        </View>
      </ScrollView>
    </Sheet>
  );
}
