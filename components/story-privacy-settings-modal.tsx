import { useCallback, useEffect, useState } from "react";
import { Alert, Keyboard, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { dismissKeyboardOr } from "@/lib/dismiss-keyboard";
import { supabase } from "@/lib/supabase";
import {
  createStoryPrivacySettings,
  DEFAULT_STORY_PRIVACY,
  loadStoryPrivacySettings,
  saveStoryPrivacySettings,
  storyPrivacyModeLabel,
  storyPrivacySummary,
  type StoryPrivacyMode,
  type StoryPrivacySettings,
} from "@/lib/story-privacy-settings";

type PrivacyFriendOption = {
  id: string;
  name: string;
  avatarUrl: string | null;
};

type Props = {
  userId: string | undefined;
  visible: boolean;
  settings: StoryPrivacySettings;
  onClose: () => void;
  onSaved: (settings: StoryPrivacySettings) => void;
};

export function StoryPrivacySettingsModal({ userId, visible, settings, onClose, onSaved }: Props) {
  const colors = useColors();
  const [draft, setDraft] = useState<StoryPrivacySettings>(settings);
  const [friends, setFriends] = useState<PrivacyFriendOption[]>([]);
  const [friendsError, setFriendsError] = useState(false);
  const [query, setQuery] = useState("");
  const [picker, setPicker] = useState<"friends_except" | "only_share_with" | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setDraft(settings);
    setQuery("");
    setPicker(null);
  }, [visible, settings]);

  useEffect(() => {
    if (!visible || !userId) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data: friendships, error } = await supabase
          .from("friendships")
          .select("user_id, friend_id")
          .eq("status", "accepted")
          .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
        if (error) throw error;
        const friendIds = [...new Set(
          (friendships ?? []).map((row: { user_id: string; friend_id: string }) =>
            row.user_id === userId ? row.friend_id : row.user_id,
          ),
        )].filter((id) => id !== userId);
        if (!friendIds.length) {
          if (!cancelled) { setFriends([]); setFriendsError(false); }
          return;
        }
        const { data: profiles, error: profilesError } = await supabase
          .from("public_profiles")
          .select("id, name, avatar_url")
          .in("id", friendIds);
        if (profilesError) throw profilesError;
        const byId = new Map((profiles ?? []).map((p: { id: string; name: string | null; avatar_url: string | null }) => [p.id, p]));
        if (cancelled) return;
        setFriendsError(false);
        setFriends(
          friendIds.map((id) => {
            const profile = byId.get(id);
            return {
              id,
              name: profile?.name?.trim() || "Amigo",
              avatarUrl: profile?.avatar_url ?? null,
            };
          }).sort((a, b) => a.name.localeCompare(b.name, "es")),
        );
      } catch {
        // Sin red se conserva la última lista cargada y se avisa; no se muestra "sin amigos".
        if (!cancelled) setFriendsError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, visible]);

  const close = useCallback(() => {
    setPicker(null);
    onClose();
  }, [onClose]);

  const confirm = useCallback(async () => {
    if (!userId || saving) return;
    const next = createStoryPrivacySettings(draft);
    if (next.mode === "only_share_with" && next.includedUserIds.length === 0) {
      Alert.alert("Elige al menos un amigo", "En «Compartir solo con…» debes seleccionar a quién pueden ver tus estados.");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveStoryPrivacySettings(userId, next);
      onSaved(saved);
      close();
    } catch {
      Alert.alert("No se pudo guardar", "No pudimos guardar la privacidad en este dispositivo. Inténtalo de nuevo.");
    } finally {
      setSaving(false);
    }
  }, [close, draft, onSaved, saving, userId]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <KeyboardSafeView modal>
      <Pressable onPress={() => dismissKeyboardOr(close)} style={{ flex: 1, justifyContent: "center", padding: 20, backgroundColor: "rgba(0,0,0,0.66)" }}>
        <Pressable onPress={() => Keyboard.dismiss()} style={{ maxHeight: "88%", borderRadius: 24, padding: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.foreground, fontSize: 19, fontWeight: "900" }}>Privacidad de mis estados</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 5 }}>
                Activa: {storyPrivacyModeLabel(settings.mode)} · {storyPrivacySummary(settings)}
              </Text>
            </View>
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Cerrar privacidad">
              <IconSymbol name="xmark" size={20} color={colors.muted} />
            </Pressable>
          </View>

          {!picker ? (
            <>
              <View style={{ gap: 10, marginTop: 18 }}>
                {([
                  ["everyone", "Todos", "Cualquier persona que vea estados"],
                  ["friends", "Amigos", "Solo tus amigos agregados"],
                  ["friends_except", "Amigos excepto…", draft.excludedUserIds.length ? `${draft.excludedUserIds.length} amigos excluidos` : "Elige a quién ocultar"],
                  ["only_share_with", "Compartir solo con…", draft.includedUserIds.length ? `${draft.includedUserIds.length} amigos seleccionados` : "Elige quién puede ver"],
                ] as const).map(([value, label, description]) => (
                  <Pressable
                    key={value}
                    onPress={() => {
                      if (value === "friends_except" || value === "only_share_with") {
                        setDraft((current) => createStoryPrivacySettings({ ...current, mode: value }));
                        setPicker(value);
                        setQuery("");
                        return;
                      }
                      setDraft(createStoryPrivacySettings({ mode: value, excludedUserIds: [], includedUserIds: [] }));
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: draft.mode === value }}
                    style={{
                      minHeight: 58,
                      borderRadius: 16,
                      paddingHorizontal: 14,
                      justifyContent: "center",
                      borderWidth: 1,
                      borderColor: draft.mode === value ? colors.primary : colors.border,
                      backgroundColor: draft.mode === value ? `${colors.primary}14` : colors.background,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "800" }}>{label}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{description}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable
                onPress={() => void confirm()}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Guardar privacidad de estados"
                style={{
                  marginTop: 18,
                  minHeight: 48,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.primary,
                  opacity: saving ? 0.6 : 1,
                }}
              >
                <Text style={{ color: colors.background, fontWeight: "900", fontSize: 15 }}>{saving ? "Guardando…" : "Guardar"}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "800", marginTop: 16 }}>
                {picker === "friends_except" ? "Excluir amigos" : "Compartir solo con"}
              </Text>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Buscar amigo…"
                returnKeyType="search"
                placeholderTextColor={colors.muted}
                style={{
                  marginTop: 10,
                  minHeight: 44,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: colors.border,
                  paddingHorizontal: 14,
                  color: colors.foreground,
                  backgroundColor: colors.background,
                }}
              />
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>
                {picker === "friends_except"
                  ? `${draft.excludedUserIds.length} amigos excluidos`
                  : `${draft.includedUserIds.length} amigos seleccionados`}
              </Text>
              <ScrollView style={{ marginTop: 10, maxHeight: 280, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
                {friends
                  .filter((friend) => !query.trim() || friend.name.toLowerCase().includes(query.trim().toLowerCase()))
                  .map((friend) => {
                    const selectedIds = picker === "friends_except" ? draft.excludedUserIds : draft.includedUserIds;
                    const selected = selectedIds.includes(friend.id);
                    return (
                      <Pressable
                        key={friend.id}
                        onPress={() => {
                          setDraft((current) => {
                            const listKey = picker === "friends_except" ? "excludedUserIds" : "includedUserIds";
                            const currentIds = current[listKey];
                            const nextIds = selected
                              ? currentIds.filter((id) => id !== friend.id)
                              : [...currentIds, friend.id];
                            return createStoryPrivacySettings({
                              ...current,
                              mode: picker,
                              [listKey]: nextIds,
                            });
                          });
                        }}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                        style={{
                          minHeight: 52,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 12,
                          paddingVertical: 8,
                          borderBottomWidth: 1,
                          borderBottomColor: `${colors.border}88`,
                        }}
                      >
                        <View
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 6,
                            borderWidth: 1.5,
                            borderColor: selected ? colors.primary : colors.border,
                            backgroundColor: selected ? colors.primary : "transparent",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          {selected ? <IconSymbol name="checkmark.circle.fill" size={14} color={colors.background} /> : null}
                        </View>
                        <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "700", flex: 1 }} numberOfLines={1}>
                          {friend.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                {!friends.length ? (
                  <Text style={{ color: friendsError ? colors.error : colors.muted, textAlign: "center", paddingVertical: 24 }}>
                    {friendsError ? "No se pudo cargar tu lista de amigos. Revisa tu conexión." : "Aún no tienes amigos agregados."}
                  </Text>
                ) : friendsError ? (
                  <Text style={{ color: colors.muted, textAlign: "center", paddingVertical: 10, fontSize: 12 }}>Sin conexión: mostrando la última lista cargada.</Text>
                ) : null}
              </ScrollView>
              <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
                <Pressable
                  onPress={() => setPicker(null)}
                  style={{
                    flex: 1,
                    minHeight: 46,
                    borderRadius: 14,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text style={{ color: colors.foreground, fontWeight: "800" }}>Listo</Text>
                </Pressable>
                <Pressable
                  onPress={() => void confirm()}
                  disabled={saving}
                  style={{
                    flex: 1,
                    minHeight: 46,
                    borderRadius: 14,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: colors.primary,
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  <Text style={{ color: colors.background, fontWeight: "900" }}>{saving ? "…" : "Guardar"}</Text>
                </Pressable>
              </View>
            </>
          )}
        </Pressable>
      </Pressable>
      </KeyboardSafeView>
    </Modal>
  );
}

export function useStoryPrivacySettings(userId: string | undefined) {
  const [settings, setSettings] = useState<StoryPrivacySettings>(DEFAULT_STORY_PRIVACY);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Al cambiar o cerrar sesión se vuelve al valor por defecto al instante: un Estado nunca debe
    // publicarse con la privacidad de otra cuenta, ni aplicarse una carga que llega tarde.
    setSettings(DEFAULT_STORY_PRIVACY);
    setVisible(false);
    if (!userId) return;
    let cancelled = false;
    void loadStoryPrivacySettings(userId).then((loaded) => {
      if (!cancelled) setSettings(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return {
    settings,
    setSettings,
    visible,
    open: () => setVisible(true),
    close: () => setVisible(false),
  };
}

export type { StoryPrivacyMode, StoryPrivacySettings };
