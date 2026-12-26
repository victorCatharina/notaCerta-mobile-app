export const UNITS = ["UN", "KG", "G", "L", "ML", "PCT", "CX", "DZ"] as const;

export type UnitType = (typeof UNITS)[number];

export function normalizeUnit(raw: string | null | undefined): UnitType {
  const clean = (raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .trim();
  if (clean === "KG" || clean === "KILO" || clean === "QUILO") return "KG";
  if (clean === "G" || clean === "GR" || clean === "GRAMA") return "G";
  if (clean === "L" || clean === "LT" || clean === "LITRO") return "L";
  if (clean === "ML") return "ML";
  if (clean === "PCT" || clean === "PT" || clean === "PC") return "PCT";
  if (clean === "CX" || clean === "CXA" || clean === "CAIXA") return "CX";
  if (clean === "DZ" || clean === "DUZIA") return "DZ";
  return "UN";
}
