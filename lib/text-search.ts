/** Minúsculas y sin acentos, para comparar textos escritos por personas. */
export const normalizeText = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export const matchesSearch = (text: string, query: string) => normalizeText(text).includes(normalizeText(query));
