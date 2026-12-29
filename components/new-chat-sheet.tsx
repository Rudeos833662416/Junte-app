import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, TextInput } from "react-native";
import { Avatar, Button, Sheet, useInputStyle } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { fetchFriends } from "@/lib/juntes/api";
import { supabase } from "@/lib/supabase";
import { matchesSearch } from "@/lib/text-search";

type Contact = { id: string; name: string; avatarUrl: string | null };

async function fetchContacts(): Promise<Contact[]> {
  const friends = await fetchFriends();
  if (!friends.length) return [];
  // La foto es opcional: si falla, se muestra la inicial.
  const { data } = await supabase.rpc("get_visible_profiles", { p_ids: friends.map((friend) => friend.id) });
  const avatars = new Map((data ?? []).map((profile) => [profile.id, profile.avatar_url ?? null]));
  return friends.map((friend) => ({ ...friend, avatarUrl: avatars.get(friend.id) ?? null }));
}

/** Elegir un amigo y abrir su chat. */
export function NewChatSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const input = useInputStyle();
  const router = useRouter();
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    fetchContacts().then((list) => {
      if (disposed) return;
      setContacts(list);
      setFailed(false);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
    };
  }, [attempt, visible]);

  const close = () => {
    setQuery("");
    onClose();
  };
  const open = (contact: Contact) => {
    close();
    router.push({ pathname: "/chat/[id]", params: { id: contact.id, name: contact.name, avatarUrl: contact.avatarUrl ?? "" } });
  };

  return (
    <Sheet visible={visible} title="Nuevo chat" onClose={close}>
      <TextInput value={query} onChangeText={setQuery} placeholder="Buscar amigo" placeholderTextColor={colors.muted} accessibilityLabel="Buscar amigo" autoCorrect={false} returnKeyType="search" style={input} />
      {contacts ? (
        <FlatList
          data={contacts.filter((contact) => matchesSearch(contact.name, query))}
          keyExtractor={(contact) => contact.id}
          keyboardShouldPersistTaps="handled"
          style={{ marginTop: 8, flexShrink: 1 }}
          ListEmptyComponent={<Text style={{ paddingVertical: 24, textAlign: "center", color: colors.muted }}>{contacts.length ? "Ningún amigo coincide con la búsqueda." : "Aún no tienes amigos agregados en Junta2."}</Text>}
          renderItem={({ item }) => (
            <Pressable onPress={() => open(item)} accessibilityRole="button" accessibilityLabel={`Chatear con ${item.name}`} style={({ pressed }) => ({ minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.6 : 1 })}>
              <Avatar name={item.name} uri={item.avatarUrl} size={44} />
              <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: "600", color: colors.foreground }}>{item.name}</Text>
            </Pressable>
          )}
        />
      ) : failed ? (
        <>
          <Text style={{ paddingVertical: 16, textAlign: "center", color: colors.muted }}>No se cargaron tus amigos. Revisa tu conexión.</Text>
          <Button label="Reintentar" secondary onPress={() => { setFailed(false); setAttempt((value) => value + 1); }} />
        </>
      ) : <ActivityIndicator color={colors.primary} style={{ paddingVertical: 24 }} />}
    </Sheet>
  );
}
