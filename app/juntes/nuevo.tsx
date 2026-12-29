import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { FormScrollView } from "@/components/form-scroll-view";
import { FriendPicker } from "@/components/juntes/friend-picker";
import { JunteFormFields, Section, ToggleRow } from "@/components/juntes/junte-form";
import { Button, IconButton } from "@/components/juntes/ui";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useJuntesList } from "@/hooks/use-juntes";
import { newClientMessageId } from "@/lib/chat-message-model";
import { createJunte, junteErrorMessage, updateJunte } from "@/lib/juntes/api";
import type { Junte, JunteForm } from "@/lib/juntes/model";

function initialForm(junte?: Junte): JunteForm {
  if (junte) return { name: junte.name, category: junte.category, startsAt: new Date(junte.starts_at), place: junte.place ?? "", venueId: junte.venue_id, reminders: junte.reminders_enabled };
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(20, 0, 0, 0);
  return { name: "", category: "birthday", startsAt: tomorrow, place: "", venueId: null, reminders: true };
}

/** Crear un junte o, con `?id=`, editar uno existente. */
export default function JunteFormScreen() {
  const colors = useColors();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth({ autoFetch: true });
  const editing = useJuntesList(user?.id).find((junte) => junte.id === id);
  // El id nace aquí: si la red se corta al crear, reintentar no duplica el junte.
  const [newId] = useState(newClientMessageId);
  const [form, setForm] = useState(() => initialForm(editing));
  const [externalInvite, setExternalInvite] = useState(true);
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    if (!form.name.trim()) return setProblem("Ponle un nombre al junte.");
    const dateChanged = !editing || form.startsAt.getTime() !== Date.parse(editing.starts_at);
    if (dateChanged && form.startsAt.getTime() <= Date.now()) return setProblem("Elige una fecha y hora futuras.");
    setProblem(null);
    setBusy(true);
    try {
      if (editing) {
        await updateJunte(editing.id, form);
        router.back();
      } else {
        await createJunte(newId, form, externalInvite, friendIds);
        router.replace(`/juntes/${newId}` as never);
      }
    } catch (error) {
      Alert.alert(editing ? "No se guardó" : "No se creó el junte", junteErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer className="px-4 pt-2" edges={["top", "bottom", "left", "right"]}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <IconButton icon="chevron-back" label="Volver" color={colors.primary} onPress={() => router.back()} />
        <Text style={{ fontSize: 22, fontWeight: "800", color: colors.foreground }}>{editing ? "Editar junte" : "Crear junte"}</Text>
      </View>
      <FormScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <JunteFormFields form={form} onChange={(patch) => setForm((current) => ({ ...current, ...patch }))} />
        {editing ? null : (
          <Section icon="people-outline" title={friendIds.length ? `Invitar amigos · ${friendIds.length}` : "Invitar amigos"}>
            <View>
              <FriendPicker selected={friendIds} onChange={setFriendIds} />
            </View>
          </Section>
        )}
        <Section icon="options-outline" title="Opciones">
          <ToggleRow title="Recordatorios" body="Aviso al grupo 1 día antes y el mismo día" value={form.reminders} onChange={(reminders) => setForm((current) => ({ ...current, reminders }))} />
          {editing ? null : <ToggleRow title="Enlace para compartir" body="Para invitar a quien aún no tiene Junta2" value={externalInvite} onChange={setExternalInvite} />}
        </Section>
      </FormScrollView>
      {problem ? <Text accessibilityRole="alert" style={{ paddingVertical: 8, fontWeight: "700", color: colors.error }}>{problem}</Text> : null}
      <View style={{ paddingVertical: 10 }}>
        <Button label={editing ? "Guardar cambios" : "Crear junte"} busy={busy} onPress={() => void submit()} />
      </View>
    </ScreenContainer>
  );
}
