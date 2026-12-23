/** Medidas de la barra flotante, tomadas de la referencia de 672 px de ancho. */
export function floatingTabBar(width: number, bottomInset: number) {
  const u = (px: number) => Math.round((px * Math.min(width, 500)) / 672);
  const height = Math.max(58, u(84));
  const bottom = Math.max(bottomInset + 6, u(27));
  return { height, bottom, side: u(22), space: height + bottom + 8 };
}

/** Colores de la barra por tema. El naranja activo se oscurece en claro para mantener contraste. */
export function tabBarTheme(scheme: "light" | "dark") {
  return scheme === "dark"
    ? { background: "#1F1E1D", border: "rgba(255, 255, 255, 0.10)", inactive: "#D8CFC2", active: "#FC4C02", shadowOpacity: 0.35 }
    : { background: "#E9E6E1", border: "rgba(17, 17, 17, 0.12)", inactive: "#3A3632", active: "#B83600", shadowOpacity: 0.18 };
}
