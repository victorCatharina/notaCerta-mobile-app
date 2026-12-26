import { CategoryName } from "../domain/categories";

export function normalizeProductName(rawName: string): string {
  return rawName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CATEGORY_RULES: Array<{ category: CategoryName; keywords: string[] }> = [
  {
    category: "Combustível",
    keywords: ["gasolina", "etanol", "alcool combustivel", "diesel", "gnv", "posto"],
  },
  {
    category: "Farmácia",
    keywords: [
      "dipirona", "paracetamol", "ibuprofeno", "remedio", "medicamento",
      "vitamina", "band aid", "curativo", "soro fisiologico", "farmacia",
    ],
  },
  {
    category: "Pet",
    keywords: ["racao", "petisco", "areia sanitaria", "coleira", "cachorro", "gato", "pedigree", "whiskas"],
  },
  {
    category: "Alimentação Fora",
    keywords: ["refeicao", "almoco", "jantar", "marmita", "restaurante", "lanchonete", "self service"],
  },
  {
    category: "Bebidas",
    keywords: [
      "refrigerante", "h2oh", "suco", "agua mineral", "cerveja",
      "vinho", "energetico", "guarana", "coca cola", "cha gelado",
    ],
  },
  {
    category: "Limpeza & Casa",
    keywords: [
      "detergente", "sabao", "amaciante", "desinfetante", "agua sanitaria",
      "esponja", "papel toalha", "saco de lixo", "limpador", "ype",
    ],
  },
  {
    category: "Higiene Pessoal",
    keywords: [
      "shampoo", "condicionador", "sabonete", "creme dental", "pasta de dente",
      "escova dental", "desodorante", "papel higienico", "absorvente", "elseve",
    ],
  },
  {
    category: "Padaria & Lanches",
    keywords: [
      "pao", "baguete", "bisnaguinha", "bolo", "croissant",
      "torrada", "biscoito", "bolacha", "salgado", "sonho",
    ],
  },
  {
    category: "Açougue & Frios",
    keywords: [
      "frango", "coracao", "carne", "bife", "alcatra", "patinho",
      "linguica", "queijo", "presunto", "margarina", "manteiga",
      "iogurte", "ricota", "requeijao", "peixe", "bacon",
    ],
  },
  {
    category: "Hortifruti",
    keywords: [
      "cebola", "tomate", "batata", "vagem", "limao", "alho",
      "abacate", "banana", "maca", "laranja", "alface", "cenoura",
      "polpa de", "maracuja", "morango", "cheiro verde",
    ],
  },
  {
    category: "Mercado (Mercearia)",
    keywords: [
      "arroz", "feijao", "macarrao", "ovos", "leite", "achocolatado",
      "amido", "mostarda", "molho", "acucar", "cafe", "farinha", "oleo", "sal",
    ],
  },
];

export function categorizeItem(itemName: string, storeName = ""): CategoryName {
  const normalizedItem = normalizeProductName(itemName);
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((kw) => normalizedItem.includes(kw))) {
      return rule.category;
    }
  }
  const normalizedStore = normalizeProductName(storeName);
  if (normalizedStore.includes("drogaria") || normalizedStore.includes("farmacia")) {
    return "Farmácia";
  }
  if (normalizedStore.includes("autoposto") || normalizedStore.includes("posto")) {
    return "Combustível";
  }
  if (normalizedStore.includes("pet")) {
    return "Pet";
  }
  if (normalizedStore.includes("supermercado") || normalizedStore.includes("mercado")) {
    return "Mercado (Mercearia)";
  }
  return "Outros";
}
