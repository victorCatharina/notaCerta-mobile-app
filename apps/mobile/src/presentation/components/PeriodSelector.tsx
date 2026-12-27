import React, { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Calendar, Check, ChevronDown, X } from "lucide-react-native";
import {
  AvailablePeriod,
  formatMonthFullName,
  formatPeriodPillLabel,
  groupPeriodsByYear,
  parseYearMonth,
  PeriodFilter,
} from "@notacerta/shared";
import { tokens } from "../theme/tokens";
import { formatCurrency } from "../utils/format";

interface PeriodPillButtonProps {
  selectedPeriod: PeriodFilter;
  onPress: () => void;
  compact?: boolean;
}

export function PeriodPillButton({
  selectedPeriod,
  onPress,
  compact = false,
}: PeriodPillButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Selecionar período. Atual: ${formatPeriodPillLabel(selectedPeriod)}`}
      style={({ pressed }) => [
        styles.pill,
        compact && styles.pillCompact,
        pressed && styles.pillPressed,
      ]}
    >
      <Calendar color={tokens.colors.brand.primary} size={compact ? 12 : 13} />
      <Text style={[styles.pillText, compact && styles.pillTextCompact]}>
        {formatPeriodPillLabel(selectedPeriod)}
      </Text>
      <ChevronDown color={tokens.colors.text.secondary} size={compact ? 13 : 14} />
    </Pressable>
  );
}

interface PeriodPickerModalProps {
  visible: boolean;
  periods: AvailablePeriod[];
  selectedPeriod: PeriodFilter;
  onSelect: (period: PeriodFilter) => void;
  onClose: () => void;
}

export function PeriodPickerModal({
  visible,
  periods,
  selectedPeriod,
  onSelect,
  onClose,
}: PeriodPickerModalProps) {
  const grouped = useMemo(() => groupPeriodsByYear(periods), [periods]);
  const totals = useMemo(() => {
    const receiptCount = periods.reduce((acc, p) => acc + p.receiptCount, 0);
    const totalAmount = periods.reduce((acc, p) => acc + p.totalAmount, 0);
    return { receiptCount, totalAmount };
  }, [periods]);

  const [selectedYearOverride, setSelectedYearOverride] = useState<number | null>(
    null
  );

  const defaultYear = useMemo(() => {
    if (grouped.length === 0) return null;
    const parsed = selectedPeriod !== "all" ? parseYearMonth(selectedPeriod) : null;
    if (parsed && grouped.some((g) => g.year === parsed.year)) {
      return parsed.year;
    }
    return grouped[0]!.year;
  }, [grouped, selectedPeriod]);

  const activeYear =
    selectedYearOverride != null &&
    grouped.some((g) => g.year === selectedYearOverride)
      ? selectedYearOverride
      : defaultYear;

  const setActiveYear = (year: number) => setSelectedYearOverride(year);

  const activeGroup = useMemo(() => {
    if (grouped.length === 0) return null;
    return grouped.find((g) => g.year === activeYear) ?? grouped[0] ?? null;
  }, [grouped, activeYear]);

  const handleSelect = (period: PeriodFilter) => {
    setSelectedYearOverride(null);
    onSelect(period);
    onClose();
  };

  const isAllSelected = selectedPeriod === "all";

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.backdropDismiss}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Fechar seletor de período"
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Selecionar período</Text>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Fechar"
            >
              <X color={tokens.colors.text.primary} size={18} />
            </Pressable>
          </View>

          <Pressable
            onPress={() => handleSelect("all")}
            style={[styles.allCard, isAllSelected && styles.optionSelected]}
          >
            <View style={styles.optionLeft}>
              <Text
                style={[
                  styles.optionTitle,
                  isAllSelected && styles.optionTitleSelected,
                ]}
              >
                Todos os períodos
              </Text>
              <Text style={styles.optionSub}>
                {totals.receiptCount === 1
                  ? "1 nota no total"
                  : `${totals.receiptCount} notas no total`}
              </Text>
            </View>
            <View style={styles.optionRight}>
              <Text
                style={[
                  styles.optionAmount,
                  isAllSelected && styles.optionTitleSelected,
                ]}
              >
                {formatCurrency(totals.totalAmount)}
              </Text>
              {isAllSelected && (
                <Check color={tokens.colors.brand.primary} size={16} />
              )}
            </View>
          </Pressable>

          {grouped.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>Nenhuma nota registrada ainda.</Text>
            </View>
          ) : (
            <>
              <View style={styles.yearSection}>
                <Text style={styles.yearLabel}>Ano</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.yearChipsRow}
                >
                  {grouped.map((group) => {
                    const active = activeGroup?.year === group.year;
                    return (
                      <Pressable
                        key={group.year}
                        onPress={() => setActiveYear(group.year)}
                        style={[
                          styles.yearChip,
                          active && styles.yearChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.yearChipText,
                            active && styles.yearChipTextActive,
                          ]}
                        >
                          {group.year}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>

              <ScrollView
                style={styles.monthsList}
                contentContainerStyle={styles.monthsListContent}
                showsVerticalScrollIndicator={false}
              >
                {(activeGroup?.periods ?? []).map((period) => {
                  const selected = selectedPeriod === period.yearMonth;
                  return (
                    <Pressable
                      key={period.yearMonth}
                      onPress={() => handleSelect(period.yearMonth)}
                      style={[
                        styles.monthRow,
                        selected && styles.optionSelected,
                      ]}
                    >
                      <View style={styles.optionLeft}>
                        <Text
                          style={[
                            styles.optionTitle,
                            selected && styles.optionTitleSelected,
                          ]}
                        >
                          {formatMonthFullName(period.month)}
                        </Text>
                        <Text style={styles.optionSub}>
                          {period.receiptCount === 1
                            ? "1 nota"
                            : `${period.receiptCount} notas`}
                        </Text>
                      </View>
                      <View style={styles.optionRight}>
                        <Text
                          style={[
                            styles.optionAmount,
                            selected && styles.optionTitleSelected,
                          ]}
                        >
                          {formatCurrency(period.totalAmount)}
                        </Text>
                        {selected && (
                          <Check
                            color={tokens.colors.brand.primary}
                            size={16}
                          />
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  pillCompact: {
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pillPressed: {
    backgroundColor: tokens.colors.bg.surfaceMuted,
  },
  pillText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  pillTextCompact: {
    fontSize: 11,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(17, 28, 23, 0.55)",
    justifyContent: "flex-end",
  },
  backdropDismiss: {
    flex: 1,
  },
  sheet: {
    backgroundColor: tokens.colors.bg.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 14,
    maxHeight: "75%",
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: tokens.colors.border.subtle,
    marginBottom: 2,
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: tokens.colors.text.primary,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: tokens.colors.bg.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  allCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  optionSelected: {
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.primary,
  },
  optionLeft: {
    flex: 1,
    gap: 2,
  },
  optionRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  optionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  optionTitleSelected: {
    color: tokens.colors.brand.dark,
  },
  optionSub: {
    fontSize: 11.5,
    fontWeight: "500",
    color: tokens.colors.text.secondary,
  },
  optionAmount: {
    fontSize: 13.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  yearSection: {
    gap: 8,
  },
  yearLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: tokens.colors.text.secondary,
  },
  yearChipsRow: {
    gap: 8,
  },
  yearChip: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  yearChipActive: {
    backgroundColor: tokens.colors.brand.primary,
    borderColor: tokens.colors.brand.primary,
  },
  yearChipText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: tokens.colors.text.secondary,
  },
  yearChipTextActive: {
    color: "#FFFFFF",
  },
  monthsList: {
    maxHeight: 300,
  },
  monthsListContent: {
    gap: 8,
  },
  monthRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  emptyBox: {
    paddingVertical: 24,
    alignItems: "center",
  },
  emptyText: {
    fontSize: 13,
    color: tokens.colors.text.secondary,
  },
});
