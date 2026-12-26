import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Search } from "lucide-react-native";
import { compareProductPrices } from "@notacerta/shared";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency, formatShortDate } from "../../presentation/utils/format";

export default function CompareScreen() {
  const { items, receipts, stores, canonicalProducts } = useAppData();
  const [selectedKey, setSelectedKey] = useState("cebola");
  const [search, setSearch] = useState("");

  const matchingProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return canonicalProducts;
    return canonicalProducts.filter((cp) => cp.displayName.toLowerCase().includes(q));
  }, [canonicalProducts, search]);

  const activeKey =
    matchingProducts.find((c) => c.canonicalKey === selectedKey)?.canonicalKey ??
    matchingProducts[0]?.canonicalKey ??
    "cebola";

  const comparison = useMemo(
    () => compareProductPrices(activeKey, items, receipts, stores, canonicalProducts),
    [activeKey, items, receipts, stores, canonicalProducts]
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Decisão de Compra</Text>

        <View style={styles.searchBar}>
          <Search color={tokens.colors.brand.primary} size={17} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Buscar produto para comparar..."
            placeholderTextColor={tokens.colors.text.muted}
            style={styles.searchInput}
          />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {matchingProducts.map((cp) => {
            const active = cp.canonicalKey === activeKey;
            return (
              <Pressable
                key={cp.canonicalKey}
                onPress={() => setSelectedKey(cp.canonicalKey)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{cp.displayName}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {comparison && (
          <>
            <Card style={styles.summaryCard}>
              <View style={styles.summaryTop}>
                <View>
                  <Text style={styles.prodTitle}>
                    {comparison.displayName} ({comparison.unit})
                  </Text>
                  <Text style={styles.prodMeta}>
                    {comparison.category} · {comparison.offers.length}{" "}
                    {comparison.offers.length === 1 ? "estabelecimento" : "estabelecimentos"}
                  </Text>
                </View>
                {comparison.savingPercent > 0 && (
                  <View style={styles.savingPill}>
                    <Text style={styles.savingPillText}>
                      Economia -{comparison.savingPercent.toFixed(1).replace(".", ",")}%
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.statsRow}>
                <View style={[styles.statBox, { backgroundColor: tokens.colors.brand.soft }]}>
                  <Text style={styles.statLabel}>Menor preço</Text>
                  <Text style={[styles.statValue, { color: tokens.colors.semantic.success }]}>
                    {formatCurrency(comparison.minPrice)}
                  </Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Preço médio</Text>
                  <Text style={styles.statValue}>{formatCurrency(comparison.avgPrice)}</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Maior preço</Text>
                  <Text style={[styles.statValue, { color: tokens.colors.semantic.danger }]}>
                    {formatCurrency(comparison.maxPrice)}
                  </Text>
                </View>
              </View>
            </Card>

            <Text style={styles.sectionTitle}>Onde comprar mais barato</Text>
            <View style={styles.rankList}>
              {comparison.offers.map((offer, index) => {
                const isBest = index === 0;
                return (
                  <View key={offer.storeId} style={[styles.rankCard, isBest && styles.rankCardBest]}>
                    <View style={styles.rankLeft}>
                      <View
                        style={[
                          styles.rankBadge,
                          {
                            backgroundColor: isBest
                              ? tokens.colors.semantic.successSoft
                              : tokens.colors.semantic.warningSoft,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.rankBadgeText,
                            {
                              color: isBest
                                ? tokens.colors.semantic.success
                                : tokens.colors.semantic.warning,
                            },
                          ]}
                        >
                          {isBest
                            ? "#1 Mais barato"
                            : `#${index + 1} +${formatCurrency(offer.diffFromBest)}/${offer.unit.toLowerCase()}`}
                        </Text>
                      </View>
                      <Text style={styles.rankStore}>{offer.storeShortName}</Text>
                      <Text style={styles.rankMeta}>
                        {offer.rawName} · {formatShortDate(offer.purchasedAt)}
                      </Text>
                    </View>
                    <View style={styles.rankRight}>
                      <Text style={[styles.rankPrice, isBest && { color: tokens.colors.brand.primary }]}>
                        {formatCurrency(offer.unitPrice)}
                      </Text>
                      <Text style={styles.rankUnit}>por {offer.unit}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  container: { padding: 16, gap: 12, paddingBottom: 24 },
  title: { fontSize: 22, fontWeight: "800", color: tokens.colors.text.primary },
  searchBar: {
    flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.brand.primary, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 12, height: 44,
  },
  searchInput: { flex: 1, fontSize: 13.5, fontWeight: "600", color: tokens.colors.text.primary },
  chipsRow: { gap: 6, paddingVertical: 2 },
  chip: {
    backgroundColor: tokens.colors.bg.surface, borderColor: tokens.colors.border.subtle,
    borderWidth: 1, borderRadius: tokens.radius.full, paddingHorizontal: 12, paddingVertical: 6,
  },
  chipActive: { backgroundColor: tokens.colors.brand.primary, borderColor: tokens.colors.brand.primary },
  chipText: { fontSize: 11.5, fontWeight: "600", color: tokens.colors.text.secondary },
  chipTextActive: { color: "#FFFFFF" },
  summaryCard: { gap: 12 },
  summaryTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  prodTitle: { fontSize: 16, fontWeight: "700", color: tokens.colors.text.primary },
  prodMeta: { fontSize: 11.5, color: tokens.colors.text.secondary, marginTop: 2 },
  savingPill: { backgroundColor: tokens.colors.semantic.successSoft, borderRadius: tokens.radius.full, paddingHorizontal: 10, paddingVertical: 4 },
  savingPillText: { fontSize: 11, fontWeight: "700", color: tokens.colors.semantic.success },
  statsRow: { flexDirection: "row", gap: 8 },
  statBox: { flex: 1, backgroundColor: tokens.colors.bg.canvas, borderRadius: 10, padding: 10, gap: 2 },
  statLabel: { fontSize: 10.5, color: tokens.colors.text.secondary },
  statValue: { fontSize: 14, fontWeight: "800", color: tokens.colors.text.primary },
  sectionTitle: { fontSize: 14.5, fontWeight: "700", color: tokens.colors.text.primary },
  rankList: { gap: 8 },
  rankCard: {
    backgroundColor: tokens.colors.bg.surface, borderColor: tokens.colors.border.subtle, borderWidth: 1,
    borderRadius: 14, padding: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10,
  },
  rankCardBest: { borderColor: tokens.colors.brand.primary, borderWidth: 1.8 },
  rankLeft: { flex: 1, gap: 4 },
  rankBadge: { alignSelf: "flex-start", borderRadius: tokens.radius.full, paddingHorizontal: 8, paddingVertical: 2 },
  rankBadgeText: { fontSize: 10.5, fontWeight: "700" },
  rankStore: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  rankMeta: { fontSize: 11, color: tokens.colors.text.secondary },
  rankRight: { alignItems: "flex-end" },
  rankPrice: { fontSize: 17, fontWeight: "800", color: tokens.colors.text.primary },
  rankUnit: { fontSize: 10.5, color: tokens.colors.text.muted },
});
