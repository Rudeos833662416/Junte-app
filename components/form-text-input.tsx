import { TextInput, type TextInputProps } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

type Props = TextInputProps & {
  /** Último campo del formulario: el teclado muestra «Listo» y se cierra. */
  last?: boolean;
  /** Acción al confirmar el último campo. */
  onSubmit?: () => void;
};

/** Campo de formulario: «Siguiente» salta al próximo campo en pantalla, sin refs y sin que el teclado parpadee. */
export function FormTextInput({ last = false, onSubmit, ...props }: Props) {
  // En un campo multilínea, Intro sigue siendo un salto de línea.
  if (props.multiline) return <TextInput {...props} />;
  return (
    <TextInput
      returnKeyType={last ? "done" : "next"}
      submitBehavior={last ? "blurAndSubmit" : "submit"}
      onSubmitEditing={() => (last ? onSubmit?.() : KeyboardController.setFocusTo("next"))}
      {...props}
    />
  );
}
