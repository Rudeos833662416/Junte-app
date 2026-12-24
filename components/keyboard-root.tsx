import { createRef, type ReactNode } from "react";
import { View } from "react-native";

/** Vista que ocupa toda la ventana; las pantallas miden su distancia al borde inferior contra ella. */
export const keyboardRootRef = createRef<View>();

/** Va una sola vez, en app/_layout.tsx, justo dentro de KeyboardProvider. */
export function KeyboardRoot({ children }: { children: ReactNode }) {
  return (
    <View ref={keyboardRootRef} collapsable={false} style={{ flex: 1 }}>
      {children}
    </View>
  );
}
