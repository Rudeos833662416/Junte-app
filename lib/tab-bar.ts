/** Medidas de la barra flotante, tomadas de la referencia de 672 px de ancho. */
export function floatingTabBar(width: number, bottomInset: number) {
  const u = (px: number) => Math.round((px * Math.min(width, 500)) / 672);
  const height = Math.max(58, u(84));
  const bottom = Math.max(bottomInset + 6, u(27));
  return { height, bottom, side: u(22), space: height + bottom + 8 };
}
