import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Download, Search, X } from "lucide-react-native";
import {
  CATEGORIES,
  CategoryName,
  formatPeriodLongLabel,
  Receipt,
  ReceiptItem,
  toComprasMercadoCsv,
} from "@notacerta/shared";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { CategoryBadge } from "../../presentation/components/CategoryBadge";
import {
  PeriodPickerModal,
  PeriodPillButton,
} from "../../presentation/components/PeriodSelector";
import { tokens } from "../../presentation/theme/tokens";
import {
  formatCurrency,
  formatDateTime,
} from "../../presentation/utils/format";

const PAGE_SIZE = 20;

export default function ReceiptsHistoryScreen() {
  const router = useRouter();
  const {
    stores,
    availablePeriods,
    selectedPeriod,
    setSelectedPeriod,
    dataVersion,
    getReceiptsPage,
    getReceiptItemsPage,
    getExportDataByPeriod,
  } = useAppData();

  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [mode, setMode] = useState<"receipts" | "items">("receipts");
  const [selectedCategory, setSelectedCategory] = useState<
    CategoryName | "Todas"
  >("Todas");
  const [periodModalVisible, setPeriodModalVisible] = useState(false);

  const [pagedReceipts, setPagedReceipts] = useState<Receipt[]>([]);
  const [receiptPreviewItems, setReceiptPreviewItems] = useState<ReceiptItem[]>(
    [],
  );
  const [receiptsTotalCount, setReceiptsTotalCount] = useState(0);
  const [receiptsHasMore, setReceiptsHasMore] = useState(false);

  const [pagedItems, setPagedItems] = useState<ReceiptItem[]>([]);
  const [itemReceiptsMap, setItemReceiptsMap] = useState<Map<string, Receipt>>(
    () => new Map(),
  );
  const [itemsTotalCount, setItemsTotalCount] = useState(0);
  const [itemsHasMore, setItemsHasMore] = useState(false);

  const [isFetching, setIsFetching] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [csvExport, setCsvExport] = useState<{
    csv: string;
    rowCount: number;
    periodLabel: string;
  } | null>(null);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const storeMap = useMemo(
    () => new Map(stores.map((s) => [s.id, s])),
    [stores],
  );

  const previewItemsByReceipt = useMemo(() => {
    const map = new Map<string, ReceiptItem[]>();
    for (const item of receiptPreviewItems) {
      const list = map.get(item.receiptId) ?? [];
      list.push(item);
      map.set(item.receiptId, list);
    }
    return map;
  }, [receiptPreviewItems]);

  useEffect(() => {
    const seq = ++requestSeqRef.current;

    const baseQuery = {
      period: selectedPeriod,
      query: debouncedQuery,
      category: selectedCategory,
      limit: PAGE_SIZE,
      offset: 0,
    };

    void Promise.resolve()
      .then(() => {
        if (seq !== requestSeqRef.current) return null;
        setIsFetching(true);
        return Promise.all([
          getReceiptsPage(baseQuery),
          getReceiptItemsPage(baseQuery),
        ]);
      })
      .then((res) => {
        if (!res || seq !== requestSeqRef.current) return;
        const [receiptsRes, itemsRes] = res;
        setPagedReceipts(receiptsRes.receipts);
        setReceiptPreviewItems(receiptsRes.items);
        setReceiptsTotalCount(receiptsRes.totalCount);
        setReceiptsHasMore(receiptsRes.hasMore);

        setPagedItems(itemsRes.items);
        setItemReceiptsMap(new Map(itemsRes.receipts.map((r) => [r.id, r])));
        setItemsTotalCount(itemsRes.totalCount);
        setItemsHasMore(itemsRes.hasMore);
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setIsFetching(false);
        }
      });
  }, [
    selectedPeriod,
    debouncedQuery,
    selectedCategory,
    dataVersion,
    getReceiptsPage,
    getReceiptItemsPage,
  ]);

  const handleLoadMore = useCallback(async () => {
    if (isLoadingMore || isFetching) return;
    const seq = requestSeqRef.current;

    if (mode === "receipts") {
      if (!receiptsHasMore) return;
      setIsLoadingMore(true);
      try {
        const res = await getReceiptsPage({
          period: selectedPeriod,
          query: debouncedQuery,
          category: selectedCategory,
          limit: PAGE_SIZE,
          offset: pagedReceipts.length,
        });
        if (seq !== requestSeqRef.current) return;
        setPagedReceipts((prev) => [...prev, ...res.receipts]);
        setReceiptPreviewItems((prev) => [...prev, ...res.items]);
        setReceiptsTotalCount(res.totalCount);
        setReceiptsHasMore(res.hasMore);
      } finally {
        if (seq === requestSeqRef.current) setIsLoadingMore(false);
      }
      return;
    }

    if (!itemsHasMore) return;
    setIsLoadingMore(true);
    try {
      const res = await getReceiptItemsPage({
        period: selectedPeriod,
        query: debouncedQuery,
        category: selectedCategory,
        limit: PAGE_SIZE,
        offset: pagedItems.length,
      });
      if (seq !== requestSeqRef.current) return;
      setPagedItems((prev) => [...prev, ...res.items]);
      setItemReceiptsMap((prev) => {
        const next = new Map(prev);
        for (const r of res.receipts) next.set(r.id, r);
        return next;
      });
      setItemsTotalCount(res.totalCount);
      setItemsHasMore(res.hasMore);
    } finally {
      if (seq === requestSeqRef.current) setIsLoadingMore(false);
    }
  }, [
    isLoadingMore,
    isFetching,
    mode,
    receiptsHasMore,
    itemsHasMore,
    selectedPeriod,
    debouncedQuery,
    selectedCategory,
    pagedReceipts.length,
    pagedItems.length,
    getReceiptsPage,
    getReceiptItemsPage,
  ]);

  const handleExportCsv = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const data = await getExportDataByPeriod(selectedPeriod);
      const csv = toComprasMercadoCsv(data.receipts, data.items, data.stores);
      setCsvExport({
        csv,
        rowCount: data.items.length,
        periodLabel: formatPeriodLongLabel(selectedPeriod),
      });
    } catch (err) {
      Alert.alert(
        "Erro ao exportar",
        err instanceof Error ? err.message : "Tente novamente.",
      );
    } finally {
      setIsExporting(false);
    }
  }, [getExportDataByPeriod, isExporting, selectedPeriod]);

  const activeHasMore = mode === "receipts" ? receiptsHasMore : itemsHasMore;
  const activeCount = mode === "receipts" ? receiptsTotalCount : itemsTotalCount;

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.title}>Histórico</Text>
          <Pressable
            onPress={() => void handleExportCsv()}
            style={styles.exportBtn}
            disabled={isExporting}
          >
            {isExporting ? (
              <ActivityIndicator
                size="small"
                color={tokens.colors.brand.primary}
              />
            ) : (
              <Download color={tokens.colors.brand.primary} size={15} />
            )}
            <Text style={styles.exportBtnText}>Baixar CSV</Text>
          </Pressable>
        </View>

        <View style={styles.periodRow}>
          <PeriodPillButton
            selectedPeriod={selectedPeriod}
            onPress={() => setPeriodModalVisible(true)}
          />
          <Text style={styles.periodSummaryText}>
            {formatPeriodLongLabel(selectedPeriod)}
          </Text>
        </View>

        <View style={styles.searchBar}>
          <Search color={tokens.colors.text.muted} size={17} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar item, mercado ou CNPJ..."
            placeholderTextColor={tokens.colors.text.muted}
            style={styles.searchInput}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery("")}>
              <X color={tokens.colors.text.muted} size={16} />
            </Pressable>
          )}
        </View>

        <View style={styles.segmented}>
          <Pressable
            onPress={() => setMode("receipts")}
            style={[
              styles.segmentBtn,
              mode === "receipts" && styles.segmentBtnActive,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                mode === "receipts" && styles.segmentTextActive,
              ]}
            >
              Por Nota ({receiptsTotalCount})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setMode("items")}
            style={[
              styles.segmentBtn,
              mode === "items" && styles.segmentBtnActive,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                mode === "items" && styles.segmentTextActive,
              ]}
            >
              Por Item ({itemsTotalCount})
            </Text>
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
        >
          {(["Todas", ...CATEGORIES] as const).map((cat) => {
            const active = selectedCategory === cat;
            return (
              <Pressable
                key={cat}
                onPress={() => setSelectedCategory(cat)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text
                  style={[styles.chipText, active && styles.chipTextActive]}
                >
                  {cat}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {isFetching ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator
              size="small"
              color={tokens.colors.brand.primary}
            />
          </View>
        ) : activeCount === 0 ? (
          <Card style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Nenhum resultado encontrado</Text>
            <Text style={styles.emptySub}>
              Tente alterar o período, a busca ou a categoria selecionada.
            </Text>
          </Card>
        ) : mode === "receipts" ? (
          <View style={styles.list}>
            {pagedReceipts.map((receipt) => {
              const store = storeMap.get(receipt.storeId);
              const recItems = (
                previewItemsByReceipt.get(receipt.id) ?? []
              ).slice(0, 3);
              return (
                <Pressable
                  key={receipt.id}
                  onPress={() => router.push(`/receipt/${receipt.id}`)}
                >
                  <Card style={styles.receiptCard}>
                    <View style={styles.receiptTop}>
                      <View style={styles.receiptInfo}>
                        <Text style={styles.storeName}>
                          {store?.name ?? "Estabelecimento"}
                        </Text>
                        <Text style={styles.receiptMeta}>
                          {formatDateTime(receipt.purchasedAt)} ·{" "}
                          {receipt.itemCount} itens
                        </Text>
                      </View>
                      <Text style={styles.receiptTotal}>
                        {formatCurrency(receipt.totalAmount)}
                      </Text>
                    </View>
                    <View style={styles.divider} />
                    {recItems.map((it) => (
                      <View key={it.id} style={styles.previewItemRow}>
                        <View style={styles.previewItemLeft}>
                          <Text
                            style={styles.previewItemName}
                            numberOfLines={1}
                          >
                            {it.cleanName || it.rawName}
                          </Text>
                          <Text style={styles.previewItemMeta}>
                            {it.category} · {it.quantity} {it.unit}
                          </Text>
                        </View>
                        <Text style={styles.previewItemVal}>
                          {formatCurrency(it.totalPrice)}
                        </Text>
                      </View>
                    ))}
                    <View style={styles.cardFooter}>
                      <Text style={styles.cnpjText}>
                        CNPJ {store?.cnpj ?? "-"}
                      </Text>
                      <Text style={styles.viewAllText}>
                        Ver todos os {receipt.itemCount} itens ›
                      </Text>
                    </View>
                  </Card>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={styles.list}>
            {pagedItems.map((it) => {
              const rec = itemReceiptsMap.get(it.receiptId);
              const st = rec ? storeMap.get(rec.storeId) : undefined;
              return (
                <Card key={it.id} style={styles.itemRowCard}>
                  <View style={styles.itemRowTop}>
                    <View style={styles.previewItemLeft}>
                      <Text style={styles.previewItemName}>
                        {it.cleanName || it.rawName}
                      </Text>
                      <Text style={styles.previewItemMeta}>
                        {st?.shortName ?? ""} · {it.quantity} {it.unit} ×{" "}
                        {formatCurrency(it.unitPrice)}
                      </Text>
                    </View>
                    <Text style={styles.receiptTotal}>
                      {formatCurrency(it.totalPrice)}
                    </Text>
                  </View>
                  <CategoryBadge category={it.category} />
                </Card>
              );
            })}
          </View>
        )}

        {!isFetching && activeHasMore && (
          <Pressable
            onPress={() => void handleLoadMore()}
            style={styles.loadMoreBtn}
            disabled={isLoadingMore}
          >
            {isLoadingMore ? (
              <ActivityIndicator
                size="small"
                color={tokens.colors.brand.primary}
              />
            ) : (
              <Text style={styles.loadMoreText}>Carregar mais</Text>
            )}
          </Pressable>
        )}
      </ScrollView>

      <PeriodPickerModal
        visible={periodModalVisible}
        periods={availablePeriods}
        selectedPeriod={selectedPeriod}
        onSelect={setSelectedPeriod}
        onClose={() => setPeriodModalVisible(false)}
      />

      <Modal
        visible={csvExport !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setCsvExport(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Exportação CSV</Text>
              <Pressable onPress={() => setCsvExport(null)}>
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>
            <Text style={styles.modalSub}>
              {csvExport?.periodLabel} · {csvExport?.rowCount ?? 0} linhas
              geradas.
            </Text>
            <ScrollView style={styles.csvBox}>
              <Text style={styles.csvMono}>{csvExport?.csv}</Text>
            </ScrollView>
            <Pressable
              onPress={() => {
                setCsvExport(null);
                Alert.alert(
                  "Exportação concluída",
                  "CSV exportado com sucesso!",
                );
              }}
              style={styles.modalBtn}
            >
              <Text style={styles.modalBtnText}>Concluir</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  container: { padding: 16, gap: 12, paddingBottom: 24 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: { fontSize: 22, fontWeight: "800", color: tokens.colors.text.primary },
  periodRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  periodSummaryText: {
    flex: 1,
    textAlign: "right",
    fontSize: 11.5,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
  exportBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  exportBtnText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: { flex: 1, fontSize: 13, color: tokens.colors.text.primary },
  segmented: {
    flexDirection: "row",
    backgroundColor: tokens.colors.bg.segmentedTrack,
    borderRadius: 11,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: "center",
  },
  segmentBtnActive: { backgroundColor: tokens.colors.bg.surface },
  segmentText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
  segmentTextActive: { fontWeight: "700", color: tokens.colors.text.primary },
  chipsRow: { gap: 6, paddingVertical: 2 },
  chip: {
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: {
    backgroundColor: tokens.colors.brand.primary,
    borderColor: tokens.colors.brand.primary,
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
  chipTextActive: { color: "#FFFFFF" },
  loadingBox: {
    paddingVertical: 28,
    alignItems: "center",
  },
  emptyCard: {
    alignItems: "center",
    gap: 4,
    paddingVertical: 24,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  emptySub: {
    fontSize: 12,
    color: tokens.colors.text.secondary,
    textAlign: "center",
  },
  list: { gap: 10 },
  receiptCard: { gap: 10 },
  receiptTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  receiptInfo: { flex: 1, gap: 2 },
  storeName: {
    fontSize: 13.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  receiptMeta: {
    fontSize: 11.5,
    fontWeight: "500",
    color: tokens.colors.text.secondary,
  },
  receiptTotal: {
    fontSize: 15,
    fontWeight: "800",
    color: tokens.colors.brand.primary,
  },
  divider: { height: 1, backgroundColor: tokens.colors.border.subtle },
  previewItemRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  previewItemLeft: { flex: 1, gap: 1 },
  previewItemName: {
    fontSize: 12.5,
    fontWeight: "600",
    color: tokens.colors.text.primary,
  },
  previewItemMeta: { fontSize: 11, color: tokens.colors.text.muted },
  previewItemVal: {
    fontSize: 12.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 2,
  },
  cnpjText: { fontSize: 11, color: tokens.colors.text.muted },
  viewAllText: {
    fontSize: 12,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  itemRowCard: { gap: 8 },
  itemRowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  loadMoreBtn: {
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(17, 28, 23, 0.55)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: tokens.colors.bg.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 12,
    maxHeight: "80%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  modalSub: { fontSize: 12, color: tokens.colors.text.secondary },
  csvBox: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    maxHeight: 280,
  },
  csvMono: {
    fontSize: 10.5,
    color: tokens.colors.text.primary,
    fontFamily: "monospace",
  },
  modalBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  modalBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
