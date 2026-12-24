import type { ReactNode } from "react";
import { Keyboard, type StyleProp, type ViewStyle } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import Reanimated, { useAnimatedStyle } from "react-native-reanimated";
import { useKeyboardPadding } from "@/hooks/use-keyboard-inset";

type Props = {
  children: ReactNode;
  /** Obligatorio dentro de un <Modal>: tiene su propia ventana. */
  modal?: boolean;
  /** Separación extra sobre el teclado. */
  gap?: number;
  /** Espacio inferior con el teclado cerrado. Sustituye a `paddingBottom` en `style`. */
  bottomInset?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * Patrón B: campo anclado abajo (chat, comentarios, modales y hojas). Acompaña al teclado fotograma a fotograma.
 * Un toque en una zona vacía cierra el teclado; botones, campos y listas reciben el toque antes que esta vista.
 */
export function KeyboardSafeView({ children, modal = false, gap = 0, bottomInset = 0, style }: Props) {
  const { ref, onLayout, padding } = useKeyboardPadding({ modal, gap, bottomInset });
  const animatedStyle = useAnimatedStyle(() => ({ paddingBottom: padding.get() }));
  return (
    <Reanimated.View
      ref={ref}
      collapsable={false}
      onLayout={onLayout}
      onStartShouldSetResponder={() => KeyboardController.isVisible()}
      onResponderRelease={() => Keyboard.dismiss()}
      style={[{ flex: 1 }, style, animatedStyle]}
    >
      {children}
    </Reanimated.View>
  );
}
