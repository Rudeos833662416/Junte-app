import { useCallback, useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, Platform, type LayoutChangeEvent, type View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fullKeyboardHeight, keyboardOverlap } from "@/lib/keyboard-overlap";

/** Altura real del teclado desde el borde inferior de la pantalla, barra de navegación incluida. */
export function useKeyboardInset() {
  const insets = useSafeAreaInsets();
  const [reportedHeight, setReportedHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, (event) => setReportedHeight(Math.max(0, event.endCoordinates?.height ?? 0)));
    const hideSub = Keyboard.addListener(hideEvent, () => setReportedHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const keyboardHeight = fullKeyboardHeight(Platform.OS, reportedHeight, insets.bottom);
  return { keyboardHeight, isKeyboardVisible: keyboardHeight > 0 };
}

/** Mide el contenedor y devuelve cuánto le tapa el teclado. Úsalo vía KeyboardSafeView salvo con hijos absolutos. */
export function useKeyboardOverlap({ modal = false }: { modal?: boolean } = {}) {
  const { keyboardHeight, isKeyboardVisible } = useKeyboardInset();
  const ref = useRef<View>(null);
  const [container, setContainer] = useState({ height: 0, bottom: 0 });

  const measure = useCallback(() => {
    ref.current?.measureInWindow((_x, y, _width, height) => {
      if (!Number.isFinite(y) || !Number.isFinite(height)) return;
      setContainer((current) => (current.height === height && current.bottom === y + height ? current : { height, bottom: y + height }));
    });
  }, []);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { height } = event.nativeEvent.layout;
      if (modal) setContainer((current) => (current.height === height ? current : { height, bottom: height }));
      else measure();
    },
    [measure, modal],
  );

  useEffect(() => {
    if (keyboardHeight > 0 && !modal) measure();
  }, [keyboardHeight, measure, modal]);

  const overlap = keyboardOverlap({ keyboardHeight, screenHeight: Dimensions.get("screen").height, container, modal });
  return { ref, onLayout, overlap, isKeyboardVisible };
}
