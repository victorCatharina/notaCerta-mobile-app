import { CategoryName } from "@notacerta/shared";

export const tokens = {
  colors: {
    brand: {
      primary: "#1F6E50",
      dark: "#144D38",
      soft: "#E7F4EE",
      border: "#B7DFC9",
      tint: "#1B5E45",
      mintText: "#D1FAE5",
      mintMuted: "#B7DFC9",
    },
    bg: {
      canvas: "#F6F8F7",
      surface: "#FFFFFF",
      darkCamera: "#0B1410",
      surfaceMuted: "#EEF3F0",
      segmentedTrack: "#E8EEEB",
    },
    border: {
      subtle: "#E3EAE6",
      frame: "#D8E2DC",
      input: "#B8C7BF",
    },
    text: {
      primary: "#111C17",
      secondary: "#52645C",
      muted: "#7D8F87",
      inverse: "#FFFFFF",
    },
    semantic: {
      success: "#15803D",
      successSoft: "#DCFCE7",
      warning: "#D97706",
      warningSoft: "#FEF3C7",
      danger: "#DC2626",
      dangerSoft: "#FEE2E2",
    },
    category: {
      "Mercado (Mercearia)": { color: "#1F6E50", soft: "#E7F4EE" },
      "Açougue & Frios": { color: "#DC2626", soft: "#FEE2E2" },
      Hortifruti: { color: "#16A34A", soft: "#DCFCE7" },
      "Padaria & Lanches": { color: "#D97706", soft: "#FEF3C7" },
      Bebidas: { color: "#0284C7", soft: "#E0F2FE" },
      "Limpeza & Casa": { color: "#0D9488", soft: "#CCFBF1" },
      "Higiene Pessoal": { color: "#7C3AED", soft: "#F3E8FF" },
      Farmácia: { color: "#E11D48", soft: "#FFE4E6" },
      Combustível: { color: "#475569", soft: "#F1F5F9" },
      Pet: { color: "#9333EA", soft: "#FAF5FF" },
      "Alimentação Fora": { color: "#EA580C", soft: "#FFEDD5" },
      Outros: { color: "#64748B", soft: "#F1F5F9" },
    } satisfies Record<CategoryName, { color: string; soft: string }>,
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
  },
  radius: {
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    full: 999,
  },
} as const;
