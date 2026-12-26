export const CATEGORIES = [
  "Mercado (Mercearia)",
  "Açougue & Frios",
  "Hortifruti",
  "Padaria & Lanches",
  "Bebidas",
  "Limpeza & Casa",
  "Higiene Pessoal",
  "Farmácia",
  "Combustível",
  "Pet",
  "Alimentação Fora",
  "Outros",
] as const;

export type CategoryName = (typeof CATEGORIES)[number];

const CATEGORY_SET = new Set<string>(CATEGORIES);

export function isCategoryName(value: string): value is CategoryName {
  return CATEGORY_SET.has(value);
}

export function coerceCategory(raw: string | null | undefined): CategoryName {
  if (raw && CATEGORY_SET.has(raw)) {
    return raw as CategoryName;
  }
  return "Outros";
}
