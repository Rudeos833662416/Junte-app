import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, Text, TextInput, View } from "react-native";
import { JunteCard } from "@/components/juntes/junte-card";
import { Button, Empty, IconButton, Sheet, useInputStyle } from "@/components/juntes/ui";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useJuntes } from "@/hooks/use-juntes";
import { junteErrorMessage, respondInvite } from "@/lib/juntes/api";
import { filterJuntes, isJunteActive, normalizeInviteCode, type Junte } from "@/lib/juntes/model";
import { forgetJunte, patchJunte } from "@/lib/juntes/store";

export default function JuntesScreen() {
  const colors = useColors();
  const router = useRouter();
  const input = useInputStyle();
  const { user } = useAuth({ autoFetch: true });
  const userId = user?.id;
  const { juntes, loading, error, refresh } = useJuntes(userId);
  const [query, setQuery] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [code, setCode] = useState("");
  const active = juntes.filter(isJunteActive).length;
  const invitations = juntes.filter((junte) => junte.my_status === "invited").length;
  const filtered = filterJuntes(juntes, query);
  const visible = [...filtered.filter((junte) => junte.my_status === "invited"), ...filtered.filter((junte) => junte.my_status !== "invited")];
  const validCode = normalizeInviteCode(code);

  const open = useCallback((junte: Junte) => router.push(`/juntes/${junte.id}` as never), [router]);
  const respond = useCallback(async (junte: Junte, accept: boolean) => {
    if (!userId) return;
    setRespondingId(junte.id);
    try {
      await respondInvite(junte.id, accept);
      if (accept) {
        await patchJunte(userId, junte.id, { my_status: "joined" });
        router.push(`/juntes/${junte.id}` as never);
      } else await forgetJunte(userId, junte.id);
      void refresh();
    } catch (cause) {
      Alert.alert("No se pudo responder", junteErrorMessage(cause));
    } finally {
      setRespondingId(null);
    }
  }, [refresh, router, userId]);
  const pullToRefresh = async () => {
    setIsRefreshing(true);
    await refresh();
    setIsRefreshing(false);
  };

  return (
    <ScreenContainer className="px-4 pt-2" edges={["top", "bottom", "left", "right"]} keyboardAware>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 12 }}>
        <IconButton icon="chevron-back" label="Volver" color={colors.primary} onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 24, fontWeight: "800", color: colors.foreground }}>Tus Juntes</Text>
          <Text style={{ fontSize: 13, color: colors.muted }}>{active} {active === 1 ? "activo" : "activos"}{invitations ? ` · ${invitations} ${invitations === 1 ? "invitación" : "invitaciones"}` : ""}</Text>
        </View>
        <Button icon="add" label="Crear junte" onPress={() => router.push("/juntes/nuevo" as never)} />
      </View>
      <View style={{ justifyContent: "center", marginBottom: 6 }}>
        <TextInput value={query} onChangeText={setQuery} placeholder="Buscar por nombre o lugar" placeholderTextColor={colors.muted} accessibilityLabel="Buscar juntes" returnKeyType="search" style={[input, { paddingLeft: 42, backgroundColor: colors.surface }]} />
        <Ionicons name="search" size={18} color={colors.muted} style={{ position: "absolute", left: 14 }} />
      </View>
      <Pressable onPress={() => setCodeOpen(true)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }}>
        <Text style={{ fontWeight: "800", color: colors.primary }}>Unirme con código</Text>
      </Pressable>
      {error ? (
        <Pressable onPress={() => void refresh()} accessibilityRole="button" accessibilityLabel="Reintentar" style={{ minHeight: 44, justifyContent: "center", marginBottom: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border }}>
          <Text style={{ fontSize: 13, color: colors.muted }}>{error} <Text style={{ fontWeight: "800", color: colors.primary }}>Reintentar</Text></Text>
        </Pressable>
      ) : null}
      {loading && !juntes.length ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(junte) => junte.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void pullToRefresh()} tintColor={colors.primary} colors={[colors.primary]} />}
          renderItem={({ item }) => <JunteCard junte={item} responding={respondingId === item.id} onOpen={open} onRespond={respond} />}
          ListEmptyComponent={juntes.length ? <Empty emoji="🔎" title="Sin resultados" body="Prueba con otro nombre o lugar." /> : (
            <Empty emoji="🎉" title="Todavía no tienes juntes" body="Crea uno, invita a tus panas y organicen todo en un solo chat.">
              <Button icon="add" label="Crear mi primer junte" onPress={() => router.push("/juntes/nuevo" as never)} />
            </Empty>
          )}
        />
      )}
      <Sheet visible={codeOpen} title="Unirme con código" onClose={() => setCodeOpen(false)}>
        <TextInput value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="Código o enlace de invitación" placeholderTextColor={colors.muted} accessibilityLabel="Código de invitación" style={[input, { marginBottom: 14 }]} />
        <Button label="Ver invitación" disabled={!validCode} onPress={() => { setCodeOpen(false); setCode(""); router.push(`/juntes/unirse/${validCode}` as never); }} />
      </Sheet>
    </ScreenContainer>
  );
}
