import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useKeyboardOverlap } from "@/hooks/use-keyboard-inset";

type Props = {
  children: ReactNode;
  /** Obligatorio dentro de un <Modal>: tiene su propia ventana y a veces se encoge solo. */
  modal?: boolean;
  /** Separación extra sobre el teclado. */
  gap?: number;
  style?: StyleProp<ViewStyle>;
};

/** Única forma de esquivar el teclado en la app; sustituye a KeyboardAvoidingView. */
export function KeyboardSafeView({ children, modal = false, gap = 0, style }: Props) {
  const { ref, onLayout, overlap } = useKeyboardOverlap({ modal });
  return (
    <View ref={ref} collapsable={false} onLayout={onLayout} style={[{ flex: 1 }, style, overlap > 0 ? { paddingBottom: overlap + gap } : null]}>
      {children}
    </View>
  );
}
