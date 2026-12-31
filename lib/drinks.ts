import type { VenueCategory } from "./map-venues";

export type DrinkCategoryId = "cerveza" | "cocteles" | "whisky" | "licor" | "vino" | "sin_alcohol";

export type DrinkCategory = { id: DrinkCategoryId; label: string; variants: string[] };

export const DRINK_CATEGORIES: DrinkCategory[] = [
  { id: "cerveza", label: "Cerveza", variants: ["Lager", "IPA", "Stout", "Pilsner", "Trigo"] },
  { id: "cocteles", label: "Cócteles", variants: ["Mojito", "Margarita", "Negroni", "Daiquiri", "Old Fashioned"] },
  { id: "whisky", label: "Whisky", variants: ["Scotch", "Bourbon", "Irish", "Rye", "Japanese"] },
  { id: "licor", label: "Licor", variants: ["Ron", "Tequila", "Vodka", "Gin", "Aguardiente"] },
  { id: "vino", label: "Vino", variants: ["Tinto", "Blanco", "Rosado", "Espumoso", "Cava"] },
  { id: "sin_alcohol", label: "Sin alcohol", variants: ["Mocktail", "Refresco", "Agua", "Jugo", "Café"] },
];

export type Drink = { category: DrinkCategoryId; categoryLabel: string; variant: string };

/** Todas las bebidas en un solo recorrido: las flechas pasan de la última de un tipo a la primera del siguiente. */
export const DRINKS: Drink[] = DRINK_CATEGORIES.flatMap(({ id, label, variants }) =>
  variants.map((variant) => ({ category: id, categoryLabel: label, variant })),
);

export function stepDrink(current: Drink, delta: 1 | -1): Drink {
  return DRINKS[(DRINKS.indexOf(current) + delta + DRINKS.length) % DRINKS.length];
}

export function stepDrinkCategory(current: Drink, delta: 1 | -1): Drink {
  const index = DRINK_CATEGORIES.findIndex((item) => item.id === current.category);
  const next = DRINK_CATEGORIES[(index + delta + DRINK_CATEGORIES.length) % DRINK_CATEGORIES.length];
  return DRINKS.find((drink) => drink.category === next.id) ?? DRINKS[0];
}

export function findDrink(variant: string | null): Drink | undefined {
  return DRINKS.find((drink) => drink.variant === variant);
}

/** Tipos de local donde tiene sentido pedir cada bebida. */
export function venueCategoriesFor(drink: Drink): VenueCategory[] {
  if (drink.variant === "Café") return ["cafe"];
  if (drink.category === "sin_alcohol") return ["cafe", "restaurant"];
  if (drink.category === "vino") return ["bar", "restaurant"];
  if (drink.category === "cerveza") return ["bar"];
  return ["bar", "club"];
}
