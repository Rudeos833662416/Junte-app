import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Alert, ScrollView, Share, Text, View } from "react-native";
import { FriendPicker } from "@/components/juntes/friend-picker";
import { Button, Sheet } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { inviteFriends, inviteLink, junteErrorMessage, setInviteLink } from "@/lib/juntes/api";
import { formatJunteDate, inviteText, junteCategory, type Junte } from "@/lib/juntes/model";

type Props = { visible: boolean; junte: Junte; memberIds: ReadonlySet<string>; onClose: () => void; onChanged: () => void };

export function InviteSheet({ visible, junte, memberIds, onClose, onChanged }: Props) {
  const colors = useColors();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const code = junte.invite_code;
  const link = code ? inviteLink(code) : "";

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (error) {
      Alert.alert("No se pudo completar", junteErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    await Clipboard.setStringAsync(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const askRenew = () => Alert.alert("¿Crear un enlace nuevo?", "El enlace y el código actuales dejarán de funcionar.", [
    { text: "Cancelar", style: "cancel" },
    { text: "Desactivar enlace", style: "destructive", onPress: () => void run(() => setInviteLink(junte.id, false)) },
    { text: "Crear nuevo", onPress: () => void run(() => setInviteLink(junte.id, true)) },
  ]);

  return (
    <Sheet visible={visible} title="Invitar al junte" onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
        <View style={{ borderRadius: 20, padding: 18, gap: 6, backgroundColor: colors.primary }}>
          <Text style={{ fontSize: 13, fontWeight: "900", color: colors.onPrimary }}>JUNTA2</Text>
          <Text style={{ fontSize: 34 }}>{junteCategory(junte.category).emoji}</Text>
          <Text style={{ fontSize: 22, fontWeight: "900", color: colors.onPrimary }}>{junte.name}</Text>
          <Text style={{ fontSize: 14, fontWeight: "700", color: colors.onPrimary }}>📅 {formatJunteDate(junte.starts_at, junte.time_zone)}</Text>
          {junte.place ? <Text style={{ fontSize: 14, fontWeight: "700", color: colors.onPrimary }}>📍 {junte.place}</Text> : null}
          {code ? <Text selectable style={{ marginTop: 6, fontSize: 18, fontWeight: "900", letterSpacing: 2, color: colors.onPrimary }}>{code}</Text> : null}
        </View>
        {code ? (
          <>
            <Text numberOfLines={1} selectable style={{ fontSize: 13, color: colors.muted }}>{link}</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}><Button secondary icon={copied ? "checkmark" : "copy-outline"} label={copied ? "Copiado" : "Copiar"} onPress={() => void copy()} /></View>
              <View style={{ flex: 1 }}><Button icon="share-social-outline" label="Compartir" onPress={() => void Share.share({ message: inviteText(junte, link, code) }).catch(() => undefined)} /></View>
            </View>
            {junte.role === "admin" ? <Button secondary label="Cambiar o desactivar enlace" busy={busy} onPress={askRenew} /> : null}
          </>
        ) : junte.role === "admin" ? (
          <Button icon="link-outline" label="Crear enlace para compartir" busy={busy} onPress={() => void run(() => setInviteLink(junte.id, true))} />
        ) : (
          <Text style={{ color: colors.muted }}>El enlace está desactivado. Puede activarlo quien administra el junte.</Text>
        )}
        <Text style={{ marginTop: 6, fontSize: 15, fontWeight: "800", color: colors.foreground }}>Tus amigos en Junta2</Text>
        {visible ? <FriendPicker selected={selected} exclude={memberIds} onChange={setSelected} /> : null}
      </ScrollView>
      {selected.length ? <Button label={`Invitar a ${selected.length}`} busy={busy} onPress={() => void run(async () => { await inviteFriends(junte.id, selected); setSelected([]); })} /> : null}
    </Sheet>
  );
}
