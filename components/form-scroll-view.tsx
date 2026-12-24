import { useIsFocused } from "@react-navigation/native";
import type { ScrollViewProps } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";

type Props = ScrollViewProps & {
  /** Aire entre el campo activo y el teclado. */
  bottomOffset?: number;
};

/**
 * Patrón A: formularios y pantallas con scroll. Lleva el campo activo encima del teclado y deja recorrer el resto.
 * No lo metas dentro de `ScreenContainer keyboardAware` ni de KeyboardSafeView: compensarían dos veces.
 * En una FlatList: `renderScrollComponent={(props) => <FormScrollView {...props} />}`.
 */
export function FormScrollView({ bottomOffset = 24, ...props }: Props) {
  const isFocused = useIsFocused();
  return <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} {...props} enabled={isFocused} bottomOffset={bottomOffset} />;
}
