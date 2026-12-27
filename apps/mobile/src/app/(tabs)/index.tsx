import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { LogOut, MapPin, ReceiptText, Settings, Tag, TrendingDown } from "lucide-react-native";
import {
  findTopSavingOpportunity,
  formatDistanceKm,
  formatGeoScopeNotice,
  formatPeriodPillLabel,
  formatRelativeAgePtBr,
} from "@notacerta/shared";
import { useAuth } from "../../application/AuthContext";
import { useAppData } from "../../application/DataContext";
import { useDraftReceipt } from "../../application/DraftReceiptContext";
import { Card } from "../../presentation/components/Card";
import { OfflineQueueBanner } from "../../presentation/components/OfflineQueueBanner";
import {
  PeriodPickerModal,
  PeriodPillButton,
} from "../../presentation/components/PeriodSelector";
import { ProgressBar } from "../../presentation/components/ProgressBar";
import { ReceiptCard } from "../../presentation/components/ReceiptCard";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency } from "../../presentation/utils/format";

export default function HomeScreen() {
  const router = useRouter();
  const { identity, signOut } = useAuth();
  const {
    isLoading,
    initError,
    retryInit,
    pendingSyncCount,
    retryPendingCloudSync,
    stores,
    receipts,
    items,
    canonicalProducts,
    pendingQueue,
    retryPendingItem,
    dismissPendingItem,
    dismissAllPendingItems,
    availablePeriods,
    selectedPeriod,
    setSelectedPeriod,
    dashboardData,
    nearbyPromotions,
    geoFilter,
    userCoords,
    requestUserLocation,
  } = useAppData();
  const { setDraft } = useDraftReceipt();
  const [periodModalVisible, setPeriodModalVisible] = useState(false);

  const { summary, categories, recentReceipts } = dashboardData;
  const topSaving = useMemo(
    () => findTopSavingOpportunity(items, receipts, stores, canonicalProducts),
    [items, receipts, stores, canonicalProducts],
  );
  const storeMap = useMemo(
    () => new Map(stores.map((s) => [s.id, s])),
    [stores],
  );
  const topPromotions = useMemo(
    () => nearbyPromotions.slice(0, 3),
    [nearbyPromotions],
  );
  const radarScopeNotice = useMemo(() => {
    const first = topPromotions[0];
    if (!first) return null;
    return formatGeoScopeNotice(
      first.scopeApplied,
      geoFilter.radiusKm,
      geoFilter.city ?? first.city,
      geoFilter.uf ?? first.uf,
    );
  }, [geoFilter.city, geoFilter.radiusKm, geoFilter.uf, topPromotions]);

  const handleDismissQueue = async () => {
    if (pendingQueue.length === 0) return;
    const first = pendingQueue[0];
    if (!first) return;

    if (Platform.OS === "web") {
      const message =
        pendingQueue.length === 1
          ? "Ignorar esta nota pendente? Ela será removida da fila."
          : `Ignorar todas as ${pendingQueue.length} notas pendentes? Elas serão removidas da fila.`;
      if (window.confirm(message)) {
        if (pendingQueue.length === 1) {
          await dismissPendingItem(first.id);
        } else {
          await dismissAllPendingItems();
        }
      }
      return;
    }

    if (pendingQueue.length === 1) {
      Alert.alert(
        "Ignorar nota pendente?",
        "Esta nota será removida da fila e não será reprocessada.",
        [
          { text: "Cancelar", style: "cancel" },
          {
            text: "Ignorar",
            style: "destructive",
            onPress: () => {
              void dismissPendingItem(first.id);
            },
          },
        ],
      );
      return;
    }

    Alert.alert(
      "Ignorar notas pendentes?",
      `Você tem ${pendingQueue.length} notas na fila offline. O que deseja fazer?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Ignorar próxima",
          onPress: () => {
            void dismissPendingItem(first.id);
          },
        },
        {
          text: "Ignorar todas",
          style: "destructive",
          onPress: () => {
            void dismissAllPendingItems();
          },
        },
      ],
    );
  };

  const handleProcessQueue = async () => {
    const first = pendingQueue[0];
    if (!first) return;
    try {
      const outcome = await retryPendingItem(first.id);
      if (outcome.kind === "draft") {
        setDraft(outcome.draft, outcome.meta);
        router.push("/receipt/draft");
      } else if (outcome.kind === "duplicate") {
        router.push(`/receipt/${outcome.receiptId}`);
      } else {
        Alert.alert(
          "Ainda offline",
          "Não foi possível conectar à SEFAZ agora.",
          [
            { text: "Manter na fila", style: "cancel" },
            {
              text: "Ignorar nota",
              style: "destructive",
              onPress: () => {
                void dismissPendingItem(outcome.pending.id);
              },
            },
          ],
        );
      }
    } catch (err) {
      Alert.alert(
        "Erro na fila offline",
        err instanceof Error ? err.message : "Tente novamente.",
        [
          { text: "Manter na fila", style: "cancel" },
          {
            text: "Ignorar nota",
            style: "destructive",
            onPress: () => {
              void dismissPendingItem(first.id);
            },
          },
        ],
      );
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={tokens.colors.brand.primary} />
      </SafeAreaView>
    );
  }

  if (initError) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>
            Não foi possível abrir os dados locais
          </Text>
          <Text style={styles.errorSub}>{initError}</Text>
          <Pressable onPress={() => void retryInit()} style={styles.retryBtn}>
            <Text style={styles.retryBtnText}>Tentar novamente</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <View style={styles.logoBox}>
              <ReceiptText color="#FFFFFF" size={16} />
            </View>
            <Text style={styles.brandTitle}>NotaCerta</Text>
          </View>
          <View style={styles.headerRight}>
            <PeriodPillButton
              selectedPeriod={selectedPeriod}
              onPress={() => setPeriodModalVisible(true)}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Abrir configurações"
              hitSlop={8}
              onPress={() => router.push("/settings")}
              style={styles.logoutBtn}
            >
              <Settings color={tokens.colors.text.secondary} size={15} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sair da conta"
              hitSlop={8}
              onPress={() => void signOut()}
              style={styles.logoutBtn}
            >
              <LogOut color={tokens.colors.text.secondary} size={15} />
            </Pressable>
          </View>
        </View>

        <OfflineQueueBanner
          count={pendingQueue.length}
          onProcess={() => void handleProcessQueue()}
          onDismiss={() => void handleDismissQueue()}
        />

        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <Text style={styles.heroSubtitle}>
              {selectedPeriod === "all"
                ? "Total acumulado"
                : `Total em ${formatPeriodPillLabel(selectedPeriod)}`}
            </Text>
            {identity && pendingSyncCount > 0 && (
              <Pressable
                onPress={() => void retryPendingCloudSync()}
                style={[styles.syncBadge, styles.syncBadgeWarn]}
              >
                <Text style={styles.syncBadgeWarnText}>
                  Sincronização pendente ({pendingSyncCount}) · Tocar
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={styles.heroTotal}>
            {formatCurrency(summary.totalAmount)}
          </Text>
          <View style={styles.heroMetricsRow}>
            <View style={styles.metricBox}>
              <Text style={styles.metricValue}>{summary.receiptCount}</Text>
              <Text style={styles.metricLabel}>notas lidas</Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricValue}>{summary.itemCount}</Text>
              <Text style={styles.metricLabel}>itens</Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricValue}>
                {formatCurrency(summary.averageTicket)}
              </Text>
              <Text style={styles.metricLabel}>ticket médio</Text>
            </View>
          </View>
        </View>

        {topSaving && topSaving.offers.length >= 2 && (
          <Pressable
            onPress={() => router.push("/(tabs)/compare")}
            style={styles.insightCard}
          >
            <View style={styles.insightIconBox}>
              <TrendingDown color={tokens.colors.brand.primary} size={18} />
            </View>
            <View style={styles.insightContent}>
              <View style={styles.insightTitleRow}>
                <Text style={styles.insightTitle} numberOfLines={2}>
                  Economize{" "}
                  {topSaving.savingPercent.toFixed(1).replace(".", ",")}%
                  comprando {topSaving.displayName}
                </Text>
              </View>
              <Text style={styles.insightSub}>
                {topSaving.offers[0]!.storeShortName}{" "}
                {formatCurrency(topSaving.offers[0]!.unitPrice)}/
                {topSaving.unit.toLowerCase()} vs{" "}
                {topSaving.offers[1]!.storeShortName}{" "}
                {formatCurrency(topSaving.offers[1]!.unitPrice)}/
                {topSaving.unit.toLowerCase()}
              </Text>
              <Text style={styles.insightMeta}>Baseado no histórico geral</Text>
            </View>
          </Pressable>
        )}

        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.radarTitleRow}>
              <Tag color={tokens.colors.brand.primary} size={15} />
              <Text style={styles.sectionTitle}>Radar de Promoções</Text>
            </View>
            <Pressable onPress={() => router.push("/(tabs)/compare")}>
              <Text style={styles.seeAllLink}>Ver radar ›</Text>
            </Pressable>
          </View>

          {!identity ? (
            <Text style={styles.emptySectionText}>
              Entre na sua conta para ver promoções verificadas na sua região.
            </Text>
          ) : topPromotions.length === 0 ? (
            <View style={styles.radarEmptyBox}>
              <Text style={styles.emptySectionText}>
                Nenhuma promoção ativa na região ainda. Escaneie uma NFC-e para alimentar o radar.
              </Text>
              {!userCoords && (
                <Pressable
                  onPress={() => void requestUserLocation()}
                  style={styles.gpsChip}
                >
                  <MapPin color={tokens.colors.brand.primary} size={13} />
                  <Text style={styles.gpsChipText}>Ativar GPS</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <View style={styles.promoList}>
              {radarScopeNotice && (
                <View style={styles.scopeBanner}>
                  <Text style={styles.scopeBannerText}>{radarScopeNotice}</Text>
                </View>
              )}
              {topPromotions.map((promo) => {
                const dist = formatDistanceKm(promo.distanceKm);
                const age = formatRelativeAgePtBr(promo.observedAt);
                return (
                  <Pressable
                    key={promo.observationId}
                    onPress={() => router.push("/(tabs)/compare")}
                    style={styles.promoRow}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.promoName} numberOfLines={1}>
                        {promo.variantDisplayName || promo.canonicalDisplayName}
                      </Text>
                      <Text style={styles.promoMeta} numberOfLines={1}>
                        {promo.storeName}
                        {dist ? ` · ${dist}` : ""}
                        {age ? ` · ${age}` : ""}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 2 }}>
                      <Text style={styles.promoPrice}>
                        {formatCurrency(promo.unitPrice)}/{promo.unit.toLowerCase()}
                      </Text>
                      {promo.promoDiscountPct != null && (
                        <View style={styles.promoPill}>
                          <Text style={styles.promoPillText}>
                            -{Math.round(promo.promoDiscountPct)}%
                          </Text>
                        </View>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </Card>

        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Gastos por Categoria</Text>
            <Text style={styles.sectionTag}>
              {categories.length} categorias
            </Text>
          </View>
          <View style={styles.catList}>
            {categories.length === 0 ? (
              <Text style={styles.emptySectionText}>
                Sem gastos registrados neste período.
              </Text>
            ) : (
              categories.map((cat) => {
                const catPalette = tokens.colors.category[cat.category];
                return (
                  <View key={cat.category} style={styles.catRow}>
                    <View style={styles.catRowTop}>
                      <Text style={styles.catName}>{cat.category}</Text>
                      <Text style={styles.catValue}>
                        {formatCurrency(cat.totalAmount)} ·{" "}
                        {Math.round(cat.percentage)}%
                      </Text>
                    </View>
                    <ProgressBar
                      percentage={cat.percentage}
                      color={catPalette.color}
                    />
                  </View>
                );
              })
            )}
          </View>
        </Card>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Últimas Notas</Text>
          <Pressable onPress={() => router.push("/(tabs)/receipts")}>
            <Text style={styles.seeAllLink}>Ver todas ›</Text>
          </Pressable>
        </View>
        <View style={styles.receiptsList}>
          {recentReceipts.length === 0 ? (
            <Card>
              <Text style={styles.emptySectionText}>
                Nenhuma nota encontrada para este período.
              </Text>
            </Card>
          ) : (
            recentReceipts.map((receipt) => (
              <ReceiptCard
                key={receipt.id}
                receipt={receipt}
                store={storeMap.get(receipt.storeId)}
                onPress={() => router.push(`/receipt/${receipt.id}`)}
              />
            ))
          )}
        </View>
      </ScrollView>

      <PeriodPickerModal
        visible={periodModalVisible}
        periods={availablePeriods}
        selectedPeriod={selectedPeriod}
        onSelect={setSelectedPeriod}
        onClose={() => setPeriodModalVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: tokens.colors.bg.canvas,
  },
  container: { padding: 16, gap: 14, paddingBottom: 24 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  logoBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: tokens.colors.brand.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  brandTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: tokens.colors.text.primary,
  },
  logoutBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCard: {
    backgroundColor: tokens.colors.brand.dark,
    borderRadius: 20,
    padding: 16,
    gap: 10,
  },
  heroTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  heroSubtitle: {
    fontSize: 12,
    fontWeight: "500",
    color: tokens.colors.brand.mintMuted,
  },
  syncBadge: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  syncBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    color: tokens.colors.semantic.successSoft,
  },
  syncBadgeWarn: { backgroundColor: tokens.colors.semantic.warningSoft },
  syncBadgeWarnText: { fontSize: 10, fontWeight: "700", color: "#92400E" },
  errorBox: { padding: 24, alignItems: "center", gap: 10, maxWidth: 320 },
  errorTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: tokens.colors.text.primary,
    textAlign: "center",
  },
  errorSub: {
    fontSize: 12.5,
    color: tokens.colors.text.secondary,
    textAlign: "center",
  },
  retryBtn: {
    marginTop: 6,
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  retryBtnText: { color: "#FFFFFF", fontSize: 13.5, fontWeight: "700" },
  heroTotal: { fontSize: 30, fontWeight: "800", color: "#FFFFFF" },
  heroMetricsRow: { flexDirection: "row", gap: 8 },
  metricBox: {
    flex: 1,
    backgroundColor: tokens.colors.brand.tint,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  metricValue: { fontSize: 13, fontWeight: "700", color: "#FFFFFF" },
  metricLabel: {
    fontSize: 10,
    fontWeight: "500",
    color: tokens.colors.brand.mintMuted,
  },
  insightCard: {
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  insightIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: tokens.colors.bg.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  insightContent: { flex: 1, gap: 2 },
  insightTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  insightTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: tokens.colors.brand.dark,
  },
  insightSub: {
    fontSize: 11.5,
    fontWeight: "500",
    color: tokens.colors.text.secondary,
  },
  insightMeta: {
    fontSize: 10.5,
    fontWeight: "600",
    color: tokens.colors.text.muted,
    marginTop: 1,
  },
  emptySectionText: {
    fontSize: 12.5,
    color: tokens.colors.text.secondary,
    textAlign: "center",
    paddingVertical: 8,
  },
  sectionCard: { gap: 12 },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  sectionTag: {
    fontSize: 11.5,
    fontWeight: "600",
    color: tokens.colors.brand.primary,
  },
  seeAllLink: {
    fontSize: 12,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  catList: { gap: 10 },
  catRow: { gap: 4 },
  catRowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catName: {
    fontSize: 12,
    fontWeight: "600",
    color: tokens.colors.text.primary,
  },
  catValue: {
    fontSize: 11.5,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
  receiptsList: { gap: 8 },
  radarTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  radarEmptyBox: { alignItems: "center", gap: 8 },
  gpsChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  gpsChipText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  scopeBanner: {
    backgroundColor: tokens.colors.semantic.warningSoft,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  scopeBannerText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#92400E",
  },
  promoList: { gap: 8 },
  promoRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: tokens.colors.bg.canvas,
    borderRadius: 12,
    padding: 10,
  },
  promoName: {
    fontSize: 12.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  promoMeta: {
    fontSize: 10.5,
    color: tokens.colors.text.secondary,
  },
  promoPrice: {
    fontSize: 13,
    fontWeight: "800",
    color: tokens.colors.brand.primary,
  },
  promoPill: {
    backgroundColor: tokens.colors.semantic.successSoft,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  promoPillText: {
    fontSize: 10,
    fontWeight: "700",
    color: tokens.colors.semantic.success,
  },
});
