import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { ChatMediaViewer } from "@/components/chat-media-viewer";
import { AlbumSheet } from "@/components/juntes/album-sheet";
import { InfoSheet } from "@/components/juntes/info-sheet";
import { InviteSheet } from "@/components/juntes/invite-sheet";
import { JunteMessageRow } from "@/components/juntes/message-row";
import { PollSheet } from "@/components/juntes/poll-sheet";
import { Button, Empty, IconButton } from "@/components/juntes/ui";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import { useJunteRoom, useJuntesList } from "@/hooks/use-juntes";
import { newClientMessageId } from "@/lib/chat-message-model";
import { junteErrorMessage, sendMessage } from "@/lib/juntes/api";
import { junteCategory, startOfDay, type JunteMessage } from "@/lib/juntes/model";
import { cancelPending, enqueueMessage, forgetJunte, retryPending } from "@/lib/juntes/store";

type Panel = "poll" | "album" | "invite" | "info" | null;

const dayOf = (message: JunteMessage) => startOfDay(new Date(message.created_at)).getTime();
function dayLabel(message: JunteMessage) {
  const days = Math.round((startOfDay(new Date()).getTime() - dayOf(message)) / 86_400_000);
  if (days <= 0) return "HOY";
  if (days === 1) return "AYER";
  return new Date(message.created_at).toLocaleDateString("es", { day: "numeric", month: "long" }).toUpperCase();
}

export default function JunteChatScreen() {
  const colors = useColors();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth({ autoFetch: true });
  const userId = user?.id;
  const junte = useJuntesList(userId).find((item) => item.id === id);
  const { messages, polls, votes, people, ready, error, refresh, loadPolls, loadOlder, vote, remove } = useJunteRoom(id, userId);
  const [text, setText] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [photo, setPhoto] = useState<string | null>(null);

  const goBack = useCallback(() => (router.canGoBack() ? router.back() : router.replace("/juntes" as never)), [router]);

  const send = useCallback((draft: Pick<JunteMessage, "kind" | "body"> & { uri?: string; width?: number; height?: number }) => {
    if (!userId) return;
    void enqueueMessage(userId, {
      id: newClientMessageId(), junte_id: id, sender_id: userId, kind: draft.kind, body: draft.body, poll_id: null, media_path: null,
      media_width: draft.width || null, media_height: draft.height || null, created_at: new Date().toISOString(), deleted_at: null,
      local: { uri: draft.uri ?? null, state: "sending" },
    }, sendMessage);
  }, [id, userId]);

  const sendText = () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    send({ kind: "text", body });
  };

  const pickPhotos = async (camera: boolean) => {
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert("Sin acceso a la cámara", "Actívalo en los ajustes del teléfono para tomar fotos.");
        return;
      }
      const result = camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 10, quality: 1 });
      if (result.canceled) return;
      setPanel(null);
      for (const asset of result.assets) send({ kind: "photo", body: "", uri: asset.uri, width: asset.width, height: asset.height });
    } catch {
      Alert.alert("No se pudo abrir", "Inténtalo de nuevo.");
    }
  };
  const addPhoto = () => Alert.alert("Agregar foto", undefined, [
    { text: "Cancelar", style: "cancel" },
    { text: "Cámara", onPress: () => void pickPhotos(true) },
    { text: "Galería", onPress: () => void pickPhotos(false) },
  ]);

  const onVote = useCallback((pollId: string, optionId: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    vote(pollId, optionId).catch((cause) => Alert.alert("No se guardó tu voto", junteErrorMessage(cause)));
  }, [vote]);
  const isAdmin = junte?.role === "admin";
  const onLongPress = useCallback((message: JunteMessage) => {
    if (message.deleted_at || message.kind === "poll" || (message.sender_id !== userId && !isAdmin)) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    Alert.alert("¿Eliminar para todos?", message.kind === "photo" ? "La foto también saldrá del álbum." : undefined, [
      { text: "Cancelar", style: "cancel" },
      { text: "Eliminar", style: "destructive", onPress: () => void remove(message).catch((cause) => Alert.alert("No se pudo eliminar", junteErrorMessage(cause))) },
    ]);
  }, [isAdmin, remove, userId]);
  const onPending = useCallback((message: JunteMessage) => {
    if (!userId) return;
    Alert.alert(message.local?.state === "failed" ? "No se envió" : "Esperando conexión", "Se enviará al reintentar o cuando vuelva internet.", [
      { text: "Descartar", style: "destructive", onPress: () => void cancelPending(userId, message.id) },
      { text: "Reintentar", onPress: () => void retryPending(userId, message.id, sendMessage) },
    ]);
  }, [userId]);

  if (!userId || (!junte && !ready)) {
    return <ScreenContainer className="items-center justify-center"><ActivityIndicator color={colors.primary} /></ScreenContainer>;
  }
  if (!junte) {
    return (
      <ScreenContainer className="px-4 pt-2">
        <IconButton icon="chevron-back" label="Volver" color={colors.primary} onPress={goBack} />
        <Empty emoji={error ? "📡" : "🚪"} title={error ? "No se pudo abrir" : "Este junte no está disponible"} body={error ?? "Puede que lo hayan borrado o que ya no estés en el grupo."}>
          {error ? <Button label="Reintentar" onPress={() => void refresh()} /> : null}
        </Empty>
      </ScreenContainer>
    );
  }

  if (junte.my_status === "invited") {
    return (
      <ScreenContainer className="px-4 pt-2">
        <IconButton icon="chevron-back" label="Volver" color={colors.primary} onPress={goBack} />
        <Empty emoji={junteCategory(junte.category).emoji} title={junte.name} body="Acepta la invitación para entrar al chat.">
          <Button label="Ver mis invitaciones" onPress={() => router.replace("/juntes" as never)} />
        </Empty>
      </ScreenContainer>
    );
  }

  const photos = messages.filter((message) => message.kind === "photo" && !message.deleted_at);
  const shortcut = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ fontSize: 13, fontWeight: "700", color: colors.foreground }}>{label}</Text>
    </Pressable>
  );

  return (
    <ScreenContainer className="px-3 pt-1" edges={["top", "bottom", "left", "right"]} keyboardAware>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <IconButton icon="chevron-back" label="Volver a tus juntes" color={colors.primary} onPress={goBack} />
        <Pressable onPress={() => setPanel("info")} accessibilityRole="button" accessibilityLabel={`Detalles de ${junte.name}`} style={{ flex: 1, minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: 28 }}>{junteCategory(junte.category).emoji}</Text>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ fontSize: 17, fontWeight: "800", color: colors.foreground }}>{junte.name}</Text>
            <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
              {junte.status === "cancelled" ? "Cancelado · " : ""}{junte.member_count} {junte.member_count === 1 ? "miembro" : "miembros"}{junte.place ? ` · ${junte.place}` : ""}
            </Text>
          </View>
        </Pressable>
        {junte.status === "active" ? <IconButton icon="share-social-outline" label="Invitar o compartir enlace" onPress={() => setPanel("invite")} /> : null}
      </View>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingVertical: 6 }}>
          {shortcut("📊 Nueva encuesta", () => setPanel("poll"))}
          {shortcut(photos.length ? `📸 Álbum (${photos.length}${messages.length >= 40 ? "+" : ""})` : "📸 Álbum", () => setPanel("album"))}
          {junte.status === "active" ? shortcut("🔗 Invitar link", () => setPanel("invite")) : null}
        </ScrollView>
      </View>
      {error ? (
        <Pressable onPress={() => void refresh()} accessibilityRole="button" accessibilityLabel="Reintentar" style={{ minHeight: 40, justifyContent: "center" }}>
          <Text style={{ fontSize: 12, textAlign: "center", color: colors.muted }}>{error} <Text style={{ fontWeight: "800", color: colors.primary }}>Reintentar</Text></Text>
        </Pressable>
      ) : null}
      <FlatList
        data={messages}
        inverted
        style={{ flex: 1 }}
        keyExtractor={(message) => message.id}
        removeClippedSubviews={false}
        initialNumToRender={16}
        windowSize={11}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => void loadOlder()}
        onEndReachedThreshold={0.6}
        contentContainerStyle={{ flexGrow: 1, paddingVertical: 8 }}
        renderItem={({ item, index }) => {
          const older = messages[index + 1];
          const newDay = !older || dayOf(older) !== dayOf(item);
          const isPoll = item.kind === "poll";
          return (
            <JunteMessageRow
              message={item}
              showName={newDay || older?.sender_id !== item.sender_id}
              dayLabel={newDay ? dayLabel(item) : null}
              userId={userId}
              sender={item.sender_id ? people.get(item.sender_id) : undefined}
              poll={item.poll_id ? polls.get(item.poll_id) : undefined}
              votes={isPoll ? votes : null}
              people={isPoll ? people : null}
              onVote={onVote}
              onLongPress={onLongPress}
              onPending={onPending}
              onOpenPhoto={setPhoto}
            />
          );
        }}
      />
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, paddingVertical: 8 }}>
        <IconButton icon="stats-chart-outline" label="Crear encuesta" color={colors.primary} onPress={() => setPanel("poll")} />
        <IconButton icon="image-outline" label="Enviar foto" color={colors.primary} onPress={addPhoto} />
        <TextInput value={text} onChangeText={setText} multiline maxLength={2000} placeholder="Mensaje" placeholderTextColor={colors.muted} accessibilityLabel="Escribe un mensaje" style={{ flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 16, paddingVertical: 11, fontSize: 15, color: colors.foreground }} />
        <Pressable onPress={sendText} disabled={!text.trim()} accessibilityRole="button" accessibilityLabel="Enviar" style={({ pressed }) => ({ width: 44, height: 44, marginLeft: 6, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? colors.primaryPressed : colors.primary, opacity: text.trim() ? 1 : 0.45 })}>
          <Ionicons name="send" size={19} color={colors.onPrimary} />
        </Pressable>
      </View>

      <PollSheet visible={panel === "poll"} junteId={id} onClose={() => setPanel(null)} onCreated={() => void loadPolls().catch(() => undefined)} />
      <AlbumSheet visible={panel === "album"} junteId={id} recent={photos} onClose={() => setPanel(null)} onAdd={addPhoto} onOpenPhoto={(uri) => { setPanel(null); setPhoto(uri); }} />
      <InviteSheet visible={panel === "invite"} junte={junte} memberIds={new Set([...people.values()].filter((person) => person.status !== "left").map((person) => person.id))} onClose={() => setPanel(null)} onChanged={() => void refresh()} />
      <InfoSheet
        visible={panel === "info"}
        junte={junte}
        userId={userId}
        people={[...people.values()]}
        onClose={() => setPanel(null)}
        onEdit={() => { setPanel(null); router.push({ pathname: "/juntes/nuevo", params: { id } } as never); }}
        onChanged={() => void refresh()}
        onLeft={() => { setPanel(null); goBack(); void forgetJunte(userId, id); }}
      />
      <ChatMediaViewer visible={Boolean(photo)} uri={photo} kind="image" onClose={() => setPhoto(null)} />
    </ScreenContainer>
  );
}
