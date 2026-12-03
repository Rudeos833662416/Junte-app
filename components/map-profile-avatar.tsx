import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";
import { profileInitials } from "@/lib/map-profile-avatar";
import { mapProfileAvatarLoader } from "@/lib/map-profile-avatar-client";
import { Image as ExpoImage } from "expo-image";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

type Props = {
  userId: string;
  /** Id del usuario que mira; si coincide con userId se pide su propia foto ("Tú"). */
  selfUserId: string | null;
  name: string;
  size?: number;
  radius?: number;
  backgroundColor?: string;
  accentColor?: string;
};

/**
 * Recuadro izquierdo de la tarjeta inferior del mapa: foto de perfil encuadrada con `cover`
 * y, si no hay foto (o falla la carga), un respaldo limpio con las iniciales.
 */
export function MapProfileAvatar({
  userId,
  selfUserId,
  name,
  size = 106,
  radius = 17,
  backgroundColor = "#FFFFFF18",
  accentColor = "#FC4C02",
}: Props) {
  const [url, setUrl] = useState<string | null>(() => mapProfileAvatarLoader.peek(userId) ?? null);
  const [failed, setFailed] = useState(false);
  const [cacheRevision, setCacheRevision] = useState(() => mapProfileAvatarLoader.getRevision());

  useEffect(() => mapProfileAvatarLoader.subscribe(setCacheRevision), []);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    const known = mapProfileAvatarLoader.peek(userId);
    setUrl(known ?? null);
    void mapProfileAvatarLoader.load(userId, selfUserId).then((next) => {
      if (!cancelled) setUrl(next);
    });
    return () => {
      cancelled = true;
    };
  }, [selfUserId, userId, cacheRevision]);

  const showImage = Boolean(url) && !failed;

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`Foto de ${name}`}
      style={[styles.box, { width: size, height: size, borderRadius: radius, backgroundColor }]}
    >
      {showImage ? (
        <ExpoImage
          source={avatarSource(url as string)}
          cachePolicy={AVATAR_CACHE_POLICY}
          contentFit="cover"
          transition={120}
          style={StyleSheet.absoluteFill}
          onError={() => setFailed(true)}
        />
      ) : (
        <Text allowFontScaling={false} style={[styles.initials, { color: accentColor, fontSize: Math.round(size * 0.34) }]}>
          {profileInitials(name)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: "hidden", alignItems: "center", justifyContent: "center" },
  initials: { fontWeight: "900", letterSpacing: 1 },
});
