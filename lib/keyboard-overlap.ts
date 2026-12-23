/**
 * React Native informa en Android `teclado - barra de navegación`. Con botones (≈48 dp) falta justo
 * esa barra y el teclado tapa lo que se escribe; con gestos apenas se nota.
 */
export function fullKeyboardHeight(platform: string, reportedHeight: number, navigationBar: number) {
  if (reportedHeight <= 0) return 0;
  return platform === "android" ? reportedHeight + Math.max(0, navigationBar) : reportedHeight;
}

/**
 * Cuánto tapa el teclado de un contenedor, según dónde está y no según el modelo de teléfono.
 * Un Modal a pantalla completa se encoge solo en unas versiones de Android y en otras no: si ya
 * cabe sobre el teclado no hay que añadir nada.
 */
export function keyboardOverlap(input: {
  keyboardHeight: number;
  screenHeight: number;
  container: { height: number; bottom: number };
  modal: boolean;
}) {
  const { keyboardHeight, screenHeight, container, modal } = input;
  if (keyboardHeight <= 0 || container.height <= 0) return 0;
  const keyboardTop = screenHeight - keyboardHeight;
  if (modal) return container.height > keyboardTop ? keyboardHeight : 0;
  return Math.max(0, container.bottom - keyboardTop);
}
