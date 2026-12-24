import { Alert, ActivityIndicator, RefreshControl, Text, View, Pressable, Platform } from "react-native";
import { FormScrollView } from "@/components/form-scroll-view";
import { FormTextInput } from "@/components/form-text-input";
import { ScreenContainer } from "@/components/screen-container";
import { useColors } from "@/hooks/use-colors";
import { useAuth } from "@/hooks/use-auth";
import { useAppRefresh } from "@/lib/app-refresh";
import { mapProfileAvatarLoader } from "@/lib/map-profile-avatar-client";
import { supabase } from "@/lib/supabase";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconSymbol } from "@/components/ui/icon-symbol";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { Image as ExpoImage } from "expo-image";
import { uploadUriToStorage, verifyPublicStorageUrl } from "@/lib/media-upload";
import { ThoughtBubble, THOUGHT_MAX } from "@/components/thought-bubble";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";
import { loadOwnProfile, peekOwnProfile, saveOwnProfile, type OwnProfile } from "@/lib/own-profile-cache";

type UploadKind = "avatar" | "cover";
type UploadState = { kind: UploadKind; progress: number; message: string };
type StorageReference = { bucket: string; path: string };

async function prepareProfileImage(uri: string, kind: UploadKind) {
  const maxWidth = kind === "avatar" ? 320 : 1080;
  const quality = kind === "avatar" ? 0.75 : 0.78;
  const context = ImageManipulator.ImageManipulator.manipulate(uri).resize({ width: maxWidth });
  const image = await context.renderAsync();
  return image.saveAsync({ compress: quality, format: ImageManipulator.SaveFormat.JPEG });
}

function parseStorageReference(value: string | null): StorageReference | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const marker = "/storage/v1/object/public/";
    const markerIndex = parsed.pathname.indexOf(marker);
    if (markerIndex < 0) return null;
    const remainder = parsed.pathname.slice(markerIndex + marker.length);
    const slashIndex = remainder.indexOf("/");
    if (slashIndex <= 0) return null;
    return { bucket: remainder.slice(0, slashIndex), path: decodeURIComponent(remainder.slice(slashIndex + 1)) };
  } catch {
    return null;
  }
}

function getInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}

export default function ProfileScreen() {
  const colors = useColors();
  const { user, loading: authLoading } = useAuth({ autoFetch: true });
  const { revision } = useAppRefresh();
  const [avatarUrl, setAvatarUrl] = useState<string | null>(() => peekOwnProfile(user?.id)?.avatarUrl ?? null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadState | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [profileName, setProfileName] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [nameLastChangedAt, setNameLastChangedAt] = useState<string | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [isSavingName, setIsSavingName] = useState(false);
  const [bio, setBio] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const hydratedForRef = useRef<string | null>(null);
  const applyProfile = useCallback((profile: Partial<OwnProfile>) => {
    setProfileName(profile.name || user?.name || user?.email?.split("@")[0] || "");
    setNameLastChangedAt(profile.nameLastChangedAt ?? null);
    setBio(profile.bio ?? "");
    setAvatarUrl(profile.avatarUrl ?? null);
    setCoverUrl(profile.coverUrl ?? null);
  }, [user]);

  const fetchProfileData = useCallback(async () => {
    if (!user) return;
    try {
      setLoadError(null);
      // Primero lo guardado en el teléfono: sin internet es lo único que habrá.
      const stored = await loadOwnProfile(user.id);
      if (stored && hydratedForRef.current !== user.id) applyProfile(stored);
      hydratedForRef.current = user.id;
      const { data: profileData, error: profileError } = await supabase
        .from("profiles")
        .select("name, bio, avatar_url, cover_url, last_name_changed_at")
        .eq("id", user.id)
        .maybeSingle();
      if (profileError || !profileData) {
        // Sin red (o con la sesión aún sin renovar) no llega la fila: se conserva lo que ya se ve.
        if (stored) return;
        applyProfile({});
        throw new Error("No se pudo cargar tu perfil. Revisa tu conexión.");
      }
      const profile: OwnProfile = {
        name: profileData.name?.trim() || "",
        bio: profileData.bio?.trim() || "",
        avatarUrl: profileData.avatar_url ?? null,
        coverUrl: profileData.cover_url ?? null,
        nameLastChangedAt: profileData.last_name_changed_at ?? null,
      };
      applyProfile(profile);
      await saveOwnProfile(user.id, profile);
    } catch (error) {
      console.warn("Error loading profile data:", error);
      setLoadError(error instanceof Error ? error.message : "No se pudo cargar tu perfil.");
    }
  }, [applyProfile, user]);

  useEffect(() => {
    void fetchProfileData();
    if (!user) return;
    const channel = supabase
      .channel(`tragos-sociales-profile-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `id=eq.${user.id}` }, () =>
        void fetchProfileData(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [fetchProfileData, revision, user]);

  const handleRefresh = useCallback(async () => { setIsRefreshing(true); try { await fetchProfileData(); } finally { setIsRefreshing(false); } }, [fetchProfileData]);

  const uploadProfileImage = async (kind: UploadKind) => {
    if (!user || uploadState) return;
    setUploadNotice(null);
    let uploadedPath: string | null = null;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Permiso necesario", "Permite el acceso a tus fotos para actualizar tu perfil.");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: kind === "avatar" ? [1, 1] : [16, 9],
        quality: 0.82,
        base64: Platform.OS === "web",
      });
      if (result.canceled || !result.assets[0]) return;
      const label = kind === "avatar" ? "foto de perfil" : "portada";
      const previousUrl = kind === "avatar" ? avatarUrl : coverUrl;
      setUploadState({ kind, progress: 10, message: `Preparando tu ${label}…` });
      const asset = result.assets[0];
      const sourceUri =
        Platform.OS === "web" && asset.base64
          ? `data:${asset.mimeType || "image/jpeg"};base64,${asset.base64}`
          : asset.uri;
      const prepared = await prepareProfileImage(sourceUri, kind);
      setUploadState({ kind, progress: 32, message: "Procesando y comprimiendo la imagen…" });
      const path = `${user.id}/profile/${kind}_${Date.now()}.jpg`;
      uploadedPath = path;
      setUploadState({ kind, progress: 58, message: "Subiendo una versión optimizada…" });
      await uploadUriToStorage("profiles", path, prepared.uri, "image/jpeg");
      setUploadState({ kind, progress: 85, message: "Guardando en tu perfil…" });
      const publicUrl = await verifyPublicStorageUrl("profiles", path, "image");
      const column = kind === "avatar" ? "avatar_url" : "cover_url";
      const { data: savedProfile, error: profileError } = await supabase
        .from("profiles")
        .update({ [column]: publicUrl } as never)
        .eq("id", user.id)
        .select(column)
        .single();
      if (profileError) throw profileError;
      if ((savedProfile as Record<string, unknown> | null)?.[column] !== publicUrl) {
        throw new Error("La imagen se subió, pero Supabase no confirmó la actualización del perfil.");
      }
      const bustedUrl = `${publicUrl}${publicUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
      if (kind === "avatar") {
        setAvatarUrl(bustedUrl);
        void saveOwnProfile(user.id, { avatarUrl: publicUrl });
        mapProfileAvatarLoader.invalidate(user.id);
      }
      else {
        setCoverUrl(bustedUrl);
        void saveOwnProfile(user.id, { coverUrl: publicUrl });
      }
      const previousReference = parseStorageReference(previousUrl);
      const safePreviousPrefix = `${user.id}/profile/${kind}_`;
      if (
        previousReference &&
        (previousReference.bucket === "profiles" || previousReference.bucket === "stories") &&
        previousReference.path.startsWith(safePreviousPrefix) &&
        previousReference.path !== path
      ) {
        setUploadState({ kind, progress: 92, message: "Limpiando la versión anterior…" });
        const { error: cleanupError } = await supabase.storage
          .from(previousReference.bucket)
          .remove([previousReference.path]);
        if (cleanupError) console.warn("No se pudo limpiar la imagen anterior:", cleanupError);
      }
      setUploadState({ kind, progress: 100, message: "Cambio guardado correctamente" });
      setUploadNotice(kind === "avatar" ? "Tu foto de perfil se actualizó." : "Tu foto de portada se actualizó.");
      await new Promise((resolve) => setTimeout(resolve, 650));
      uploadedPath = null;
    } catch (error) {
      if (uploadedPath) {
        const { error: rollbackError } = await supabase.storage.from("profiles").remove([uploadedPath]);
        if (rollbackError) console.warn("No se pudo limpiar la nueva imagen tras el error:", rollbackError);
      }
      Alert.alert("No se pudo actualizar el perfil", error instanceof Error ? error.message : "Inténtalo de nuevo.");
    } finally {
      setUploadState(null);
    }
  };

  const getNameAvailableAt = () => {
    if (!nameLastChangedAt) return null;
    return new Date(nameLastChangedAt).getTime() + 7 * 24 * 60 * 60 * 1000;
  };

  const handleStartNameEdit = () => {
    const availableAt = getNameAvailableAt();
    if (availableAt && Date.now() < availableAt) {
      const days = Math.ceil((availableAt - Date.now()) / (24 * 60 * 60 * 1000));
      Alert.alert(
        "Cambio de nombre limitado",
        `Podrás cambiar tu nombre nuevamente en ${days} día${days === 1 ? "" : "s"}.`,
      );
      return;
    }
    setNameDraft(profileName);
    setIsEditingName(true);
    setUploadNotice(null);
  };

  const handleCancelNameEdit = () => {
    if (!isSavingName) {
      setNameDraft(profileName);
      setIsEditingName(false);
    }
  };

  const handleSaveName = async () => {
    if (!user || isSavingName) return;
    const nextName = nameDraft.trim().replace(/\s+/g, " ");
    if (nextName.length < 2 || nextName.length > 20) {
      Alert.alert("Nombre no válido", "Usa un nombre de entre 2 y 20 caracteres.");
      return;
    }
    try {
      setIsSavingName(true);
      const { data, error } = await supabase
        .from("profiles")
        .update({ name: nextName })
        .eq("id", user.id)
        .select("name, last_name_changed_at")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("No se encontró tu perfil para guardar el nombre.");
      setProfileName(data.name?.trim() || nextName);
      setNameLastChangedAt(data.last_name_changed_at ?? new Date().toISOString());
      setIsEditingName(false);
      Alert.alert("Nombre actualizado", "Podrás modificarlo nuevamente dentro de 7 días.");
    } catch (error) {
      Alert.alert("No se pudo actualizar el nombre", error instanceof Error ? error.message : "Inténtalo de nuevo.");
    } finally {
      setIsSavingName(false);
    }
  };

  if (authLoading) {
    return (
      <ScreenContainer className="items-center justify-center p-6">
        <ActivityIndicator color={colors.primary} />
        <Text className="mt-3 text-sm text-muted">Cargando tu perfil…</Text>
      </ScreenContainer>
    );
  }

  const email = user?.email || "";

  return (
    <ScreenContainer className="px-5 pt-3">
        <FormScrollView
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 48 }}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} tintColor={colors.primary} colors={[colors.primary]} />}
        >
          <View
            className="mb-6 overflow-hidden rounded-3xl border shadow-lg"
            style={{ borderColor: `${colors.border}AA`, backgroundColor: colors.surface }}
          >
            <Pressable
              disabled={Boolean(uploadState)}
              onPress={() => void uploadProfileImage("cover")}
              accessibilityLabel="Cambiar foto de portada"
              style={({ pressed }) => ({ opacity: pressed ? 0.9 : 1 })}
            >
              <View className="relative h-44 w-full bg-midnight">
                {coverUrl ? (
                  <ExpoImage
                    source={avatarSource(coverUrl)}
                    style={{ width: "100%", height: "100%" }}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                ) : (
                  <View
                    className="h-full w-full items-center justify-center"
                    style={{ backgroundColor: `${colors.primary}18` }}
                  >
                    <IconSymbol name="photo.fill" size={28} color={colors.muted} />
                    <Text className="mt-2 text-xs font-bold uppercase tracking-wider text-muted">
                      Toca para añadir foto de portada
                    </Text>
                  </View>
                )}
              </View>
            </Pressable>

            <View className="items-center px-5 pb-5">
              <Pressable
                disabled={Boolean(uploadState)}
                onPress={() => void uploadProfileImage("avatar")}
                accessibilityLabel="Cambiar foto de perfil"
                style={{ marginTop: -40 }}
              >
                <View
                  className="h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4"
                  style={{ borderColor: colors.surface, backgroundColor: colors.primary }}
                >
                  {avatarUrl ? (
                    <ExpoImage
                      source={avatarSource(avatarUrl)}
                      style={{ width: "100%", height: "100%" }}
                      contentFit="cover"
                      cachePolicy={AVATAR_CACHE_POLICY}
                    />
                  ) : (
                    <Text className="text-3xl font-bold" style={{ color: colors.background }}>
                      {getInitials(profileName || email)}
                    </Text>
                  )}
                </View>
              </Pressable>

              {isEditingName ? (
                <View className="mt-3 w-full flex-row items-center gap-2">
                  <FormTextInput
                    last
                    onSubmit={() => { if (!isSavingName) void handleSaveName(); }}
                    value={nameDraft}
                    onChangeText={setNameDraft}
                    maxLength={20}
                    className="flex-1 rounded-xl border px-3 py-2 text-center text-lg font-bold text-foreground"
                    style={{ borderColor: colors.border, backgroundColor: colors.background }}
                    placeholder="Tu nombre"
                    placeholderTextColor={colors.muted}
                    autoFocus
                  />
                  <Pressable onPress={() => void handleSaveName()} disabled={isSavingName} accessibilityRole="button" accessibilityLabel="Guardar nombre" style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ color: colors.primary, fontWeight: "700" }}>{isSavingName ? "…" : "OK"}</Text>
                  </Pressable>
                  <Pressable onPress={handleCancelNameEdit}>
                    <Text style={{ color: colors.muted }}>✕</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable onPress={handleStartNameEdit} className="mt-3 flex-row items-center gap-2">
                  <Text className="text-2xl font-bold text-foreground">
                    {profileName || email || "Tu perfil"}
                  </Text>
                  <IconSymbol name="pencil" size={16} color={colors.muted} />
                </Pressable>
              )}

              {uploadNotice ? (
                <Text className="mt-2 text-xs" style={{ color: colors.success }}>
                  {uploadNotice}
                </Text>
              ) : null}
              {loadError ? <View className="mt-2 w-full rounded-xl border p-3" style={{ borderColor: `${colors.error}66`, backgroundColor: `${colors.error}12` }}><Text className="text-sm text-foreground">{loadError}</Text><Pressable onPress={() => void handleRefresh()} accessibilityRole="button" accessibilityLabel="Reintentar cargar perfil" style={{ minHeight: 44, justifyContent: "center" }}><Text className="font-bold" style={{ color: colors.primary }}>Reintentar</Text></Pressable></View> : null}
              {uploadState ? (
                <Text className="mt-2 text-xs text-muted">
                  {uploadState.message} ({uploadState.progress}%)
                </Text>
              ) : null}




              <View style={{ marginTop: 12, width: "100%", alignItems: "center", paddingHorizontal: 8 }}>
                <ThoughtBubble
                  text={bio}
                  editable
                  floating={false}
                  placeholder="¿En qué estás pensando?"
                  onSave={async (next) => {
                    if (!user) return;
                    const cleaned = next.trim().replace(/\s+/g, " ").slice(0, THOUGHT_MAX);
                    const { error } = await supabase
                      .from("profiles")
                      .update({ bio: cleaned || null })
                      .eq("id", user.id);
                    if (error) {
                      Alert.alert("No se pudo guardar", error.message);
                      throw error;
                    }
                    setBio(cleaned);
                  }}
                />
              </View>
            </View>
          </View>

        </FormScrollView>
    </ScreenContainer>
  );
}
