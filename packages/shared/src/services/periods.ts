import { AvailablePeriod, PeriodFilter, Receipt } from "../domain/entities";

export const MONTH_SHORT_PT_BR = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
] as const;

export const MONTH_FULL_PT_BR = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const EXPLICIT_OFFSET_OR_DATE_REGEX =
  /^(\d{4}-\d{2})-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?[+-]\d{2}:?\d{2})?$/;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getCurrentLocalYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function isValidYearMonth(value: string): boolean {
  return YEAR_MONTH_REGEX.test(value);
}

export function parseYearMonth(
  yearMonth: string
): { year: number; month: number } | null {
  if (!isValidYearMonth(yearMonth)) return null;
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5, 7));
  return { year, month };
}

export function extractYearMonthFromIso(iso: string): string {
  const trimmed = iso.trim();
  const explicitMatch = EXPLICIT_OFFSET_OR_DATE_REGEX.exec(trimmed);
  if (explicitMatch?.[1] && isValidYearMonth(explicitMatch[1])) {
    return explicitMatch[1];
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return getCurrentLocalYearMonth();
  }

  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function formatMonthShortName(month: number): string {
  return MONTH_SHORT_PT_BR[month - 1] ?? "";
}

export function formatMonthFullName(month: number): string {
  return MONTH_FULL_PT_BR[month - 1] ?? "";
}

export function formatPeriodPillLabel(period: PeriodFilter): string {
  if (period === "all") return "Todos";
  const parsed = parseYearMonth(period);
  if (!parsed) return "Todos";
  return `${formatMonthShortName(parsed.month)} ${parsed.year}`;
}

export function formatPeriodLongLabel(period: PeriodFilter): string {
  if (period === "all") return "Todos os períodos";
  const parsed = parseYearMonth(period);
  if (!parsed) return "Todos os períodos";
  return `${formatMonthFullName(parsed.month)} de ${parsed.year}`;
}

export interface YearPeriodGroup {
  year: number;
  periods: AvailablePeriod[];
  receiptCount: number;
  totalAmount: number;
}

export function groupPeriodsByYear(
  periods: AvailablePeriod[]
): YearPeriodGroup[] {
  const byYear = new Map<number, AvailablePeriod[]>();
  for (const period of periods) {
    const list = byYear.get(period.year) ?? [];
    list.push(period);
    byYear.set(period.year, list);
  }

  return Array.from(byYear.entries())
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => {
      const sorted = [...list].sort((a, b) => b.month - a.month);
      const receiptCount = sorted.reduce((acc, p) => acc + p.receiptCount, 0);
      const totalAmount = round2(
        sorted.reduce((acc, p) => acc + p.totalAmount, 0)
      );
      return { year, periods: sorted, receiptCount, totalAmount };
    });
}

export function computeAvailablePeriodsFromReceipts(
  receipts: Receipt[]
): AvailablePeriod[] {
  const buckets = new Map<
    string,
    { year: number; month: number; receiptCount: number; totalAmount: number }
  >();

  for (const receipt of receipts) {
    const yearMonth = extractYearMonthFromIso(receipt.purchasedAt);
    const parsed = parseYearMonth(yearMonth);
    if (!parsed) continue;
    const current = buckets.get(yearMonth) ?? {
      year: parsed.year,
      month: parsed.month,
      receiptCount: 0,
      totalAmount: 0,
    };
    current.receiptCount += 1;
    current.totalAmount = round2(current.totalAmount + receipt.totalAmount);
    buckets.set(yearMonth, current);
  }

  return Array.from(buckets.entries())
    .map(([yearMonth, data]) => ({
      yearMonth,
      year: data.year,
      month: data.month,
      receiptCount: data.receiptCount,
      totalAmount: data.totalAmount,
    }))
    .sort((a, b) => b.year - a.year || b.month - a.month);
}

export function resolveDefaultPeriod(periods: AvailablePeriod[]): PeriodFilter {
  return periods[0]?.yearMonth ?? "all";
}

export function resolveNextPeriodAfterSave(
  current: PeriodFilter,
  savedYearMonth: string
): PeriodFilter {
  if (current === "all" || current === savedYearMonth) {
    return current;
  }
  return isValidYearMonth(savedYearMonth) ? savedYearMonth : current;
}

export function reconcileSelectedPeriod(
  current: PeriodFilter,
  periods: AvailablePeriod[]
): PeriodFilter {
  if (current === "all") return "all";
  if (periods.some((p) => p.yearMonth === current)) return current;
  return resolveDefaultPeriod(periods);
}
