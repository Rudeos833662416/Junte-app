import { useCallback, useEffect, useRef, useState } from "react";
import { useIsFocused } from "@react-navigation/native";
import type { LayoutChangeEvent, View } from "react-native";
import { KeyboardController, KeyboardEvents, useGenericKeyboardHandler, useWindowDimensions } from "react-native-keyboard-controller";
import { useDerivedValue, useSharedValue } from "react-native-reanimated";
import { keyboardRootRef } from "@/components/keyboard-root";
import { keyboardPadding, modalShrankItself } from "@/lib/keyboard-overlap";

const currentHeight = () => (KeyboardController.isVisible() ? KeyboardController.state().height : 0);

/**
 * Altura real del teclado desde el borde inferior de la pantalla, barra de navegación incluida.
 * No usar `Keyboard` de React Native: en Android 11+ avisa una sola vez, al cambiar la visibilidad, y si
 * en ese instante la altura aún es 0 el teclado se queda tapando el campo (visto con barra de 3 botones).
 */
export function useKeyboardInset() {
  const [keyboardHeight, setKeyboardHeight] = useState(currentHeight);

  useEffect(() => {
    const onShow = ({ height }: { height: number }) => {
      if (height > 0) setKeyboardHeight(height);
    };
    const onHide = () => setKeyboardHeight(0);
    // "Will" mueve la pantalla a la vez que el teclado; "Did" corrige si la altura final fue otra.
    const subscriptions = [
      KeyboardEvents.addListener("keyboardWillShow", onShow),
      KeyboardEvents.addListener("keyboardDidShow", onShow),
      KeyboardEvents.addListener("keyboardWillHide", onHide),
      KeyboardEvents.addListener("keyboardDidHide", onHide),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);

  return { keyboardHeight, isKeyboardVisible: keyboardHeight > 0 };
}

/** Altura del teclado fotograma a fotograma, en el hilo de UI. */
function useKeyboardFrame() {
  const frame = useSharedValue(currentHeight());

  useGenericKeyboardHandler(
    {
      onMove: (event) => {
        "worklet";
        frame.set(event.height);
      },
      onInteractive: (event) => {
        "worklet";
        frame.set(event.height);
      },
      onEnd: (event) => {
        "worklet";
        frame.set(event.height);
      },
    },
    [],
  );

  // Red de seguridad: si el fabricante se salta la animación, el valor final se aplica igualmente.
  useEffect(() => {
    const subscriptions = [
      KeyboardEvents.addListener("keyboardDidShow", ({ height }) => {
        if (height > 0) frame.set(height);
      }),
      KeyboardEvents.addListener("keyboardDidHide", () => frame.set(0)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [frame]);

  return frame;
}

type KeyboardPaddingOptions = {
  /** Dentro de un <Modal>, que tiene su propia ventana. */
  modal?: boolean;
  /** Separación sobre el teclado. */
  gap?: number;
  /** Espacio inferior con el teclado cerrado (normalmente, la barra de navegación). */
  bottomInset?: number;
};

/** Espacio inferior animado que deja un contenedor a salvo del teclado. Úsalo vía KeyboardSafeView salvo con hijos absolutos. */
export function useKeyboardPadding({ modal = false, gap = 0, bottomInset = 0 }: KeyboardPaddingOptions = {}) {
  const { keyboardHeight, isKeyboardVisible } = useKeyboardInset();
  const { height: windowHeight } = useWindowDimensions();
  const isFocused = useIsFocused();
  const frame = useKeyboardFrame();
  const ref = useRef<View>(null);
  const [gapBelow, setGapBelow] = useState(0);
  const [modalHeight, setModalHeight] = useState(0);

  // Se mide contra la raíz y no contra la pantalla: `measureInWindow` descuenta la barra de estado en
  // edge-to-edge, y en pantalla dividida la ventana no llega al borde. Restando ambas, el error se anula.
  const measure = useCallback(() => {
    keyboardRootRef.current?.measureInWindow((_rootX, rootY, _rootWidth, rootHeight) => {
      ref.current?.measureInWindow((_x, y, _width, height) => {
        const next = rootY + rootHeight - (y + height);
        if (Number.isFinite(next) && rootHeight > 0 && height > 0) setGapBelow(next);
      });
    });
  }, []);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (modal) setModalHeight(event.nativeEvent.layout.height);
      else measure();
    },
    [measure, modal],
  );

  useEffect(() => {
    if (keyboardHeight > 0 && !modal) measure();
  }, [keyboardHeight, measure, modal]);

  // Las pantallas que quedan debajo de otra siguen montadas: no se recolocan con el teclado de la de arriba.
  const enabled = modal ? !modalShrankItself({ modalHeight, windowHeight, keyboardHeight }) : isFocused;
  const below = modal ? 0 : gapBelow;
  const padding = useDerivedValue(() => keyboardPadding({ keyboardHeight: enabled ? frame.get() : 0, gapBelow: below, gap, bottomInset }));

  return { ref, onLayout, padding, isKeyboardVisible };
}
