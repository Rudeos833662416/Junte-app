import { useCallback, useRef } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

const ORIGINAL_CAN = require("@/assets/images/bebe-conmigo-original.png");

/** Tamaño en dp con la misma proporción 2:3 de siempre, un 10 % mayor para leerse mejor. */
export const BRINDIS_CAN_WIDTH = 44;
export const BRINDIS_CAN_HEIGHT = 66;
const NAME_TAG_HEIGHT = 18;
const NAME_TAG_GAP = 2;
const MARKER_HEIGHT = BRINDIS_CAN_HEIGHT + NAME_TAG_GAP + NAME_TAG_HEIGHT;

/** El punto geográfico es la base de la lata (no el centro de la etiqueta). */
export const BRINDIS_MARKER_ANCHOR = { x: 0.5, y: BRINDIS_CAN_HEIGHT / MARKER_HEIGHT } as const;

type Props = {
  name: string;
  /** Notifica cuando lata y etiqueta ya pintaron, para que el Marker deje de trackear. */
  onBitmapReady?: () => void;
};

/**
 * Icono de Brindis para <Marker> de react-native-maps en Android.
 * - Image nativo (no expo-image) con fadeDuration={0} y resizeMethod="resize": el decodificador
 *   reduce el PNG al tamaño final en vez de escalarlo con interpolación (más nítido).
 * - Tamaños fijos de alto y ancho de contenido: el bitmap mide justo lo que se ve, así las
 *   zonas transparentes no roban toques a los marcadores vecinos.
 * - allowFontScaling={false}: el alto de la etiqueta no cambia con la fuente del sistema,
 *   por lo que el ancla (anchor) sigue clavada en la base de la lata.
 */
export function BrindisMapMarkerIcon({ name, onBitmapReady }: Props) {
  const imageReadyRef = useRef(false);
  const tagReadyRef = useRef(false);
  const notifiedRef = useRef(false);

  const notifyIfReady = useCallback(() => {
    if (notifiedRef.current || !imageReadyRef.current || !tagReadyRef.current) return;
    notifiedRef.current = true;
    onBitmapReady?.();
  }, [onBitmapReady]);

  const handleImageReady = useCallback(() => {
    imageReadyRef.current = true;
    notifyIfReady();
  }, [notifyIfReady]);

  const handleTagLayout = useCallback(() => {
    tagReadyRef.current = true;
    notifyIfReady();
  }, [notifyIfReady]);

  return (
    <View style={styles.wrap} pointerEvents="none" collapsable={false}>
      <Image
        source={ORIGINAL_CAN}
        style={styles.can}
        resizeMode="contain"
        resizeMethod="resize"
        fadeDuration={0}
        onLoad={handleImageReady}
        onLoadEnd={handleImageReady}
        accessibilityLabel={`Brindis de ${name}`}
      />
      <View style={styles.nameTag} collapsable={false} onLayout={handleTagLayout}>
        <Text numberOfLines={1} allowFontScaling={false} style={styles.nameText}>
          {name}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: MARKER_HEIGHT,
    alignItems: "center",
    justifyContent: "flex-start",
  },
  can: {
    width: BRINDIS_CAN_WIDTH,
    height: BRINDIS_CAN_HEIGHT,
  },
  nameTag: {
    marginTop: NAME_TAG_GAP,
    height: NAME_TAG_HEIGHT,
    maxWidth: 84,
    paddingHorizontal: 7,
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: "rgba(3, 8, 18, 0.94)",
    borderWidth: 1,
    borderColor: "#FFFFFF33",
  },
  nameText: {
    color: "#F7FBFF",
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "800",
    textAlign: "center",
  },
});
