/**
 * Cálculos del teclado, sin nada del modelo de teléfono. Corren también en el hilo de UI ("worklet").
 * `keyboardHeight` se mide desde el borde inferior de la ventana de la app, barra de navegación incluida.
 */

/** Espacio inferior que necesita un contenedor: el reposo (`bottomInset`) o el teclado, lo que sea mayor. */
export function keyboardPadding(input: { keyboardHeight: number; gapBelow: number; gap: number; bottomInset: number }) {
  "worklet";
  // Lo que queda por debajo del contenedor (barra de pestañas) ya tapa parte del teclado.
  const overlap = Math.max(0, input.keyboardHeight - Math.max(0, input.gapBelow));
  // La separación crece con el teclado para que no haya un salto al empezar la animación.
  return Math.max(input.bottomInset, overlap + Math.min(input.gap, overlap));
}

/** Algunas versiones de Android encogen solas la ventana de un Modal; en ese caso no hay que añadir nada. */
export function modalShrankItself(input: { modalHeight: number; windowHeight: number; keyboardHeight: number }) {
  const { modalHeight, windowHeight, keyboardHeight } = input;
  if (modalHeight <= 0 || windowHeight <= 0 || keyboardHeight <= 0) return false;
  return modalHeight <= windowHeight - keyboardHeight;
}
