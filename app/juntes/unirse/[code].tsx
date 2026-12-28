import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, View } from "react-native";
import { Button, Empty, IconButton } from "@/components/juntes/ui";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { joinByCode, junteErrorMessage, previewInvite, type InvitePreview } from "@/lib/juntes/api";
import { formatJunteDate, junteCategory, normalizeInviteCode } from "@/lib/juntes/model";
import { savePendingInvite } from "@/lib/juntes/store";

/** Destino de socialsip://juntes/unirse/<CÓDIGO>. */
export default function JoinJunteScreen() {
  const colors = useColors();
  const router = useRouter();
  const { code: rawCode } = useLocalSearchParams<{ code: string }>();
  const code = normalizeInviteCode(rawCode ?? "");
  const { user, loading } = useAuth({ autoFetch: true });
  const userId = user?.id;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ invite: InvitePreview | null; error: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!code || loading) return;
    // Sin sesión la app va a Iniciar sesión: se guarda para volver aquí al entrar.
    if (!userId) {
      void savePendingInvite(code);
      return;
    }
    let disposed = false;
    previewInvite(code)
      .then((invite) => {
        if (!disposed) setResult({ invite, error: null });
      })
      .catch((error) => {
        if (!disposed) setResult({ invite: null, error: junteErrorMessage(error) });
      });
    return () => {
      disposed = true;
    };
  }, [attempt, code, loading, userId]);

  const join = async () => {
    if (!code || busy) return;
    setBusy(true);
    try {
      router.replace(`/juntes/${await joinByCode(code)}` as never);
    } catch (error) {
      Alert.alert("No pudiste unirte", junteErrorMessage(error));
      setBusy(false);
    }
  };

  const invite = result?.invite;
  return (
    <ScreenContainer className="px-4 pt-2" edges={["top", "bottom", "left", "right"]}>
      <IconButton icon="close" label="Cerrar" onPress={() => (router.canGoBack() ? router.back() : router.replace("/juntes" as never))} />
      {invite ? (
        <View style={{ flex: 1, justifyContent: "center", gap: 10 }}>
          <Text style={{ fontSize: 64, textAlign: "center" }}>{junteCategory(invite.category).emoji}</Text>
          <Text style={{ fontSize: 14, textAlign: "center", color: colors.muted }}>Te invitaron a</Text>
          <Text style={{ fontSize: 28, fontWeight: "900", textAlign: "center", color: colors.foreground }}>{invite.name}</Text>
          <Text style={{ fontSize: 15, textAlign: "center", color: colors.foreground }}>📅 {formatJunteDate(invite.starts_at)}</Text>
          {invite.place ? <Text style={{ fontSize: 15, textAlign: "center", color: colors.foreground }}>📍 {invite.place}</Text> : null}
          <Text style={{ fontSize: 14, marginBottom: 16, textAlign: "center", color: colors.muted }}>{invite.member_count} {invite.member_count === 1 ? "miembro" : "miembros"}</Text>
          <Button label={invite.joined ? "Abrir junte" : "Unirme"} busy={busy} onPress={() => void join()} />
        </View>
      ) : !code || result ? (
        <Empty emoji={result?.error ? "📡" : "🔗"} title={result?.error ? "No se pudo abrir la invitación" : "Esta invitación ya no es válida"} body={result?.error ?? "Pide un enlace o código nuevo a quien te invitó."}>
          {result?.error ? <Button label="Reintentar" onPress={() => { setResult(null); setAttempt((value) => value + 1); }} /> : null}
        </Empty>
      ) : (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 60 }} />
      )}
    </ScreenContainer>
  );
}
