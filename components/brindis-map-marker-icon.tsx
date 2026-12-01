import { useCallback, useRef } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

const ORIGINAL_CAN = require("@/assets/images/bebe-conmigo-original.png");

type Props = {
  name: string;
  /** Notifica cuando el bitmap está listo para que el Marker deje de trackear. */
  onBitmapReady?: () => void;
};

/**
 * Icono de Brindis pensado para <Marker> de react-native-maps en Android.
 * Usa Image nativo (no expo-image) + fadeDuration={0} y tamaños fijos para
 * que Google Maps capture un bitmap opaco, no transparente.
 */
export function BrindisMapMarkerIcon({ name, onBitmapReady }: Props) {
  const notifiedRef = useRef(false);

  const notifyReady = useCallback(() => {
    if (notifiedRef.current) return;
    notifiedRef.current = true;
    onBitmapReady?.();
  }, [onBitmapReady]);

  return (
    <View style={styles.wrap} pointerEvents="none" collapsable={false}>
      <Image
        source={ORIGINAL_CAN}
        style={styles.can}
        resizeMode="contain"
        fadeDuration={0}
        onLoad={notifyReady}
        onLoadEnd={notifyReady}
        accessibilityLabel={`Brindis de ${name}`}
      />
      <View style={styles.nameTag} collapsable={false}>
        <Text numberOfLines={1} style={styles.nameText}>
          {name}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: 64,
    height: 82,
    alignItems: "center",
    justifyContent: "flex-start",
  },
  can: {
    width: 40,
    height: 60,
  },
  nameTag: {
    marginTop: 2,
    maxWidth: 72,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: "rgba(3, 8, 18, 0.92)",
    borderWidth: 1,
    borderColor: "#FFFFFF22",
  },
  nameText: {
    color: "#F7FBFF",
    fontSize: 10,
    fontWeight: "800",
    textAlign: "center",
  },
});
