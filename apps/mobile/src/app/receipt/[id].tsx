import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Check, ChevronLeft, Scale, Sparkles, Trash2, X } from "lucide-react-native";
import {
  CATEGORIES,
  CategoryName,
  formatGeoScopeNotice,
  ReceiptItem,
  ReceiptXrayDTO,
  XrayStatus,
} from "@notacerta/shared";
import { useAuth } from "../../application/AuthContext";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { CategoryBadge } from "../../presentation/components/CategoryBadge";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency, formatDateTime } from "../../presentation/utils/format";

export default function ReceiptDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { identity } = useAuth();
  const {
    receipts,
    stores,
    items,
    geoFilter,
    getReceiptXray,
    updateItemCategory,
    deleteReceipt,
  } = useAppData();
  const [editingItem, setEditingItem] = useState<ReceiptItem | null>(null);
  const [xray, setXray] = useState<ReceiptXrayDTO | null>(null);
  const [xrayLoading, setXrayLoading] = useState(false);

  const receipt = receipts.find((r) => r.id === id);
  const store = receipt ? stores.find((s) => s.id === receipt.storeId) : undefined;

  useEffect(() => {
    const canFetch = Boolean(
      identity && receipt && receipt.accessKey.replace(/\D/g, "").length === 44
    );
    if (!canFetch || !receipt) {
      return;
    }
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setXrayLoading(true);
        return getReceiptXray(receipt.accessKey);
      })
      .then((res) => {
        if (!cancelled) setXray(res);
      })
      .catch(() => {
        if (!cancelled) setXray(null);
      })
      .finally(() => {
        if (!cancelled) setXrayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [getReceiptXray, identity, receipt]);

  const activeXray =
    identity && receipt && receipt.accessKey.replace(/\D/g, "").length === 44
      ? xray
      : null;

  const xrayByCanonical = useMemo(() => {
    const map = new Map<string, ReceiptXrayDTO["items"][number]>();
    for (const xi of activeXray?.items ?? []) {
      map.set(`${xi.canonicalKey}::${xi.unit}`, xi);
    }
    return map;
  }, [activeXray]);

  const xrayScopeNotice = useMemo(() => {
    if (!activeXray) return null;
    return formatGeoScopeNotice(
      activeXray.scopeApplied,
      geoFilter.radiusKm,
      geoFilter.city,
      geoFilter.uf
    );
  }, [activeXray, geoFilter.city, geoFilter.radiusKm, geoFilter.uf]);

  const receiptItems = useMemo(
    () => items.filter((it) => it.receiptId === id),
    [items, id]
  );

  const nameCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of receiptItems) {
      map.set(it.normalizedName, (map.get(it.normalizedName) ?? 0) + 1);
    }
    return map;
  }, [receiptItems]);

  if (!receipt) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.notFound}>
          <Text style={styles.title}>Nota não encontrada</Text>
          <Pressable onPress={() => router.back()} style={styles.backFallback}>
            <Text style={styles.backFallbackText}>Voltar</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const handleDelete = () => {
    if (!receipt) return;
    const executeDelete = async () => {
      await deleteReceipt(receipt.id);
      router.back();
    };
    if (Platform.OS === "web") {
      if (
        window.confirm(
          "Excluir esta nota fiscal? Ela será removida do seu histórico local e sincronizada com a nuvem."
        )
      ) {
        void executeDelete();
      }
      return;
    }
    Alert.alert(
      "Excluir nota fiscal?",
      "Ela será removida do seu histórico local e sincronizada com a nuvem.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: () => {
            void executeDelete();
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backRow}>
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Detalhes da Nota</Text>
        </Pressable>
        <View style={styles.headerRight}>
          <View style={styles.validatedPill}>
            <Text style={styles.validatedText}>Salva</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Excluir nota"
            hitSlop={8}
            onPress={handleDelete}
            style={styles.deleteBtn}
          >
            <Trash2 color={tokens.colors.semantic.danger} size={16} />
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <Card style={styles.storeCard}>
          <Text style={styles.storeName}>{store?.name ?? "Estabelecimento"}</Text>
          <Text style={styles.storeMeta}>
            CNPJ {store?.cnpj ?? "-"} · {formatDateTime(receipt.purchasedAt)}
          </Text>
          <Text style={styles.accessKey}>Chave: {receipt.accessKey}</Text>
          <View style={styles.totalsRow}>
            <Text style={styles.itemsCount}>{receiptItems.length} linhas</Text>
            <Text style={styles.totalValue}>Total: {formatCurrency(receipt.totalAmount)}</Text>
          </View>
        </Card>

        {identity && (
          <Card style={styles.xrayCard}>
            <View style={styles.xrayHeader}>
              <View style={styles.xrayTitleRow}>
                <Scale color={tokens.colors.brand.primary} size={16} />
                <Text style={styles.xrayTitle}>Raio-X da Compra</Text>
              </View>
              {activeXray && activeXray.potentialSavingsTotal > 0 && (
                <View style={styles.xraySavingPill}>
                  <Text style={styles.xraySavingText}>
                    Economia pot.: {formatCurrency(activeXray.potentialSavingsTotal)}
                  </Text>
                </View>
              )}
            </View>
            {xrayLoading ? (
              <ActivityIndicator size="small" color={tokens.colors.brand.primary} />
            ) : !activeXray || activeXray.scopeApplied === "none" ? (
              <Text style={styles.xrayMeta}>
                Ainda não há preços comunitários na janela de ±7 dias desta compra para comparar.
              </Text>
            ) : (
              <>
                {xrayScopeNotice && (
                  <Text style={styles.xrayNotice}>{xrayScopeNotice}</Text>
                )}
                <Text style={styles.xrayMeta}>
                  Comparação com preços médios da região (±7 dias da data da nota).
                </Text>
              </>
            )}
          </Card>
        )}

        <View style={styles.infoBanner}>
          <Sparkles color={tokens.colors.brand.primary} size={16} />
          <Text style={styles.infoBannerText}>
            Toque na categoria de qualquer item para reclassificar.
          </Text>
        </View>

        <View style={styles.itemsList}>
          {receiptItems.map((it) => {
            const isRepeated = (nameCounts.get(it.normalizedName) ?? 0) > 1;
            const xrayItem = xrayByCanonical.get(`${it.canonicalKey}::${it.unit}`);
            const xrayBadge: Record<
              XrayStatus,
              { label: string; bg: string; color: string }
            > = {
              good_deal: {
                label: "Bom negócio",
                bg: tokens.colors.semantic.successSoft,
                color: tokens.colors.semantic.success,
              },
              average: {
                label: "Na média",
                bg: "#F1F5F9",
                color: tokens.colors.text.secondary,
              },
              expensive: {
                label: "Acima da região",
                bg: tokens.colors.semantic.dangerSoft,
                color: tokens.colors.semantic.danger,
              },
              no_data: {
                label: "Sem ref.",
                bg: "#F1F5F9",
                color: tokens.colors.text.muted,
              },
            };
            const badge = xrayItem ? xrayBadge[xrayItem.status] : null;
            return (
              <Card key={it.id} style={styles.itemCard}>
                <View style={styles.itemTop}>
                  <View style={styles.itemLeft}>
                    <Text style={styles.itemName}>{it.cleanName || it.rawName}</Text>
                    <Text style={styles.itemSub}>
                      {String(it.quantity).replace(".", ",")} {it.unit} ×{" "}
                      {formatCurrency(it.unitPrice)}
                    </Text>
                  </View>
                  <Text style={styles.itemTotal}>{formatCurrency(it.totalPrice)}</Text>
                </View>
                <View style={styles.tagsRow}>
                  <CategoryBadge
                    category={it.category}
                    showCaret
                    onPress={() => setEditingItem(it)}
                  />
                  {isRepeated && (
                    <View style={styles.groupedPill}>
                      <Text style={styles.groupedText}>Repetido na nota</Text>
                    </View>
                  )}
                  {badge && xrayItem?.status !== "no_data" && (
                    <View style={[styles.groupedPill, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.groupedText, { color: badge.color }]}>
                        {badge.label}
                      </Text>
                    </View>
                  )}
                </View>
                {xrayItem &&
                  xrayItem.status === "expensive" &&
                  xrayItem.regionMinPrice != null && (
                    <Text style={styles.xrayHint}>
                      Menor na região: {formatCurrency(xrayItem.regionMinPrice)}/
                      {xrayItem.unit.toLowerCase()}
                      {xrayItem.bestStoreName ? ` (${xrayItem.bestStoreName})` : ""}
                    </Text>
                  )}
              </Card>
            );
          })}
        </View>
      </ScrollView>

      <Modal
        visible={editingItem !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Alterar Categoria</Text>
              <Pressable onPress={() => setEditingItem(null)}>
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>
            <Text style={styles.modalItemName} numberOfLines={2}>
              {editingItem?.cleanName || editingItem?.rawName}
            </Text>
            <ScrollView style={{ maxHeight: 340 }}>
              <View style={styles.catOptions}>
                {CATEGORIES.map((cat) => {
                  const selected = editingItem?.category === cat;
                  const pal = tokens.colors.category[cat];
                  return (
                    <Pressable
                      key={cat}
                      onPress={async () => {
                        if (!editingItem) return;
                        await updateItemCategory(editingItem.id, cat as CategoryName);
                        setEditingItem(null);
                      }}
                      style={[
                        styles.catOption,
                        selected && {
                          borderColor: tokens.colors.brand.primary,
                          backgroundColor: tokens.colors.brand.soft,
                        },
                      ]}
                    >
                      <View style={styles.catOptionLeft}>
                        <View style={[styles.dot, { backgroundColor: pal.color }]} />
                        <Text style={styles.catOptionText}>{cat}</Text>
                      </View>
                      {selected && <Check color={tokens.colors.brand.primary} size={18} />}
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  notFound: { flex: 1, justifyContent: "center", alignItems: "center", gap: 12 },
  backFallback: { backgroundColor: tokens.colors.brand.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  backFallbackText: { color: "#FFFFFF", fontWeight: "700" },
  header: { paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  deleteBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: tokens.colors.semantic.dangerSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 18, fontWeight: "800", color: tokens.colors.text.primary },
  validatedPill: { backgroundColor: tokens.colors.semantic.successSoft, borderRadius: tokens.radius.full, paddingHorizontal: 10, paddingVertical: 4 },
  validatedText: { fontSize: 11, fontWeight: "700", color: tokens.colors.semantic.success },
  container: { padding: 16, gap: 10, paddingBottom: 24 },
  storeCard: { gap: 5 },
  storeName: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  storeMeta: { fontSize: 11.5, color: tokens.colors.text.secondary },
  accessKey: { fontSize: 10.5, color: tokens.colors.text.muted },
  totalsRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
  itemsCount: { fontSize: 12, fontWeight: "600", color: tokens.colors.text.secondary },
  totalValue: { fontSize: 15.5, fontWeight: "800", color: tokens.colors.brand.primary },
  infoBanner: {
    backgroundColor: tokens.colors.brand.soft, borderColor: tokens.colors.brand.border,
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9,
    flexDirection: "row", alignItems: "center", gap: 8,
  },
  infoBannerText: { flex: 1, fontSize: 11.5, fontWeight: "500", color: tokens.colors.brand.dark },
  itemsList: { gap: 8 },
  itemCard: { gap: 8 },
  itemTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  itemLeft: { flex: 1, gap: 2 },
  itemName: { fontSize: 12.5, fontWeight: "700", color: tokens.colors.text.primary },
  itemSub: { fontSize: 11, color: tokens.colors.text.secondary },
  itemTotal: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  tagsRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  groupedPill: { backgroundColor: "#F1F5F9", borderRadius: tokens.radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  groupedText: { fontSize: 10.5, fontWeight: "600", color: tokens.colors.text.secondary },
  xrayCard: { gap: 6, borderColor: tokens.colors.brand.border },
  xrayHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  xrayTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  xrayTitle: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  xraySavingPill: { backgroundColor: tokens.colors.semantic.warningSoft, borderRadius: tokens.radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  xraySavingText: { fontSize: 10.5, fontWeight: "700", color: "#92400E" },
  xrayNotice: { fontSize: 11, fontWeight: "600", color: "#92400E" },
  xrayMeta: { fontSize: 11.5, color: tokens.colors.text.secondary, lineHeight: 16 },
  xrayHint: { fontSize: 11, fontWeight: "600", color: tokens.colors.semantic.danger },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(17, 28, 23, 0.55)", justifyContent: "flex-end" },
  modalCard: { backgroundColor: tokens.colors.bg.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 12 },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  modalTitle: { fontSize: 16, fontWeight: "700", color: tokens.colors.text.primary },
  modalItemName: { fontSize: 12.5, fontWeight: "600", color: tokens.colors.text.secondary },
  catOptions: { gap: 8 },
  catOption: {
    borderWidth: 1, borderColor: tokens.colors.border.subtle, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 11, flexDirection: "row", justifyContent: "space-between", alignItems: "center",
  },
  catOptionLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  catOptionText: { fontSize: 13.5, fontWeight: "600", color: tokens.colors.text.primary },
});
