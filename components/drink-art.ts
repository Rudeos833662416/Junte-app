/** Vasos de cada bebida. `bottom` y `level` son la altura del fondo y del líquido, de 0 (arriba) a 1 (abajo). */
type DrinkArt = { empty: number; full: number; bottom: number; level: number };

const DRINK_ART: Record<string, DrinkArt> = {
  Lager: { empty: require("@/assets/drinks/mug-empty.webp"), full: require("@/assets/drinks/mug-lager.webp"), bottom: 0.771, level: 0.338 },
  IPA: { empty: require("@/assets/drinks/pint-empty.webp"), full: require("@/assets/drinks/pint-ipa.webp"), bottom: 0.871, level: 0.244 },
  Stout: { empty: require("@/assets/drinks/pint-empty.webp"), full: require("@/assets/drinks/pint-stout.webp"), bottom: 0.871, level: 0.244 },
  Pilsner: { empty: require("@/assets/drinks/weizen-empty.webp"), full: require("@/assets/drinks/weizen-pilsner.webp"), bottom: 0.861, level: 0.249 },
  Trigo: { empty: require("@/assets/drinks/weizen-empty.webp"), full: require("@/assets/drinks/weizen-trigo.webp"), bottom: 0.861, level: 0.249 },
  Mojito: { empty: require("@/assets/drinks/highball-empty.webp"), full: require("@/assets/drinks/highball-mojito.webp"), bottom: 0.875, level: 0.359 },
  Margarita: { empty: require("@/assets/drinks/coupe-empty.webp"), full: require("@/assets/drinks/coupe-margarita.webp"), bottom: 0.511, level: 0.327 },
  Daiquiri: { empty: require("@/assets/drinks/coupe-empty.webp"), full: require("@/assets/drinks/coupe-daiquiri.webp"), bottom: 0.511, level: 0.327 },
  Negroni: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-negroni.webp"), bottom: 0.734, level: 0.502 },
  "Old Fashioned": { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-oldfashioned.webp"), bottom: 0.734, level: 0.502 },
  Scotch: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-scotch.webp"), bottom: 0.734, level: 0.502 },
  Bourbon: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-bourbon.webp"), bottom: 0.734, level: 0.502 },
  Irish: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-irish.webp"), bottom: 0.734, level: 0.502 },
  Rye: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-rye.webp"), bottom: 0.734, level: 0.502 },
  Japanese: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-japanese.webp"), bottom: 0.734, level: 0.502 },
  Ron: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-ron.webp"), bottom: 0.734, level: 0.502 },
  Vodka: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-vodka.webp"), bottom: 0.734, level: 0.502 },
  Gin: { empty: require("@/assets/drinks/rocks-empty.webp"), full: require("@/assets/drinks/rocks-gin.webp"), bottom: 0.734, level: 0.502 },
  Tequila: { empty: require("@/assets/drinks/shot-empty.webp"), full: require("@/assets/drinks/shot-tequila.webp"), bottom: 0.789, level: 0.372 },
  Aguardiente: { empty: require("@/assets/drinks/shot-empty.webp"), full: require("@/assets/drinks/shot-aguardiente.webp"), bottom: 0.789, level: 0.372 },
  Tinto: { empty: require("@/assets/drinks/wine-empty.webp"), full: require("@/assets/drinks/wine-tinto.webp"), bottom: 0.536, level: 0.324 },
  Blanco: { empty: require("@/assets/drinks/wine-empty.webp"), full: require("@/assets/drinks/wine-blanco.webp"), bottom: 0.536, level: 0.324 },
  Rosado: { empty: require("@/assets/drinks/wine-empty.webp"), full: require("@/assets/drinks/wine-rosado.webp"), bottom: 0.536, level: 0.324 },
  Espumoso: { empty: require("@/assets/drinks/flute-empty.webp"), full: require("@/assets/drinks/flute-espumoso.webp"), bottom: 0.588, level: 0.186 },
  Cava: { empty: require("@/assets/drinks/flute-empty.webp"), full: require("@/assets/drinks/flute-cava.webp"), bottom: 0.588, level: 0.186 },
  Mocktail: { empty: require("@/assets/drinks/highball-empty.webp"), full: require("@/assets/drinks/highball-mocktail.webp"), bottom: 0.875, level: 0.359 },
  Refresco: { empty: require("@/assets/drinks/highball-empty.webp"), full: require("@/assets/drinks/highball-refresco.webp"), bottom: 0.875, level: 0.359 },
  Agua: { empty: require("@/assets/drinks/highball-empty.webp"), full: require("@/assets/drinks/highball-agua.webp"), bottom: 0.875, level: 0.359 },
  Jugo: { empty: require("@/assets/drinks/highball-empty.webp"), full: require("@/assets/drinks/highball-jugo.webp"), bottom: 0.875, level: 0.359 },
  "Café": { empty: require("@/assets/drinks/cup-empty.webp"), full: require("@/assets/drinks/cup-cafe.webp"), bottom: 0.647, level: 0.381 },
};

export function drinkArt(variant: string): DrinkArt {
  return DRINK_ART[variant] ?? DRINK_ART.Lager;
}
