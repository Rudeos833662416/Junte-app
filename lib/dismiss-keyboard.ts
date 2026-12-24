import { Keyboard } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

/** Fondo de un modal: el primer toque cierra el teclado y el segundo, el modal. Así no se pierde lo escrito. */
export function dismissKeyboardOr(action: () => void) {
  if (KeyboardController.isVisible()) Keyboard.dismiss();
  else action();
}
