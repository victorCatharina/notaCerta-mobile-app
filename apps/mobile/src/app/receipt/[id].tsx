import React, { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Check, ChevronLeft, Sparkles, X } from "lucide-react-native";
import { CATEGORIES, CategoryName, ReceiptItem } from "@notacerta/shared";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { CategoryBadge } from "../../presentation/components/CategoryBadge";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency, formatDateTime } from "../../presentation/utils/format";

export default function ReceiptDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { receipts, stores, items, updateItemCategory } = useAppData();
  const [editingItem, setEditingItem] = useState<ReceiptItem | null>(null);

  const receipt = receipts.find((r) => r.id === id);
  const store = receipt ? stores.find((s) => s.id === receipt.storeId) : undefined;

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

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backRow}>
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Detalhes da Nota</Text>
        </Pressable>
        <View style={styles.validatedPill}>
          <Text style={styles.validatedText}>Salva</Text>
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

        <View style={styles.infoBanner}>
          <Sparkles color={tokens.colors.brand.primary} size={16} />
          <Text style={styles.infoBannerText}>
            Toque na categoria de qualquer item para reclassificar.
          </Text>
        </View>

        <View style={styles.itemsList}>
          {receiptItems.map((it) => {
            const isRepeated = (nameCounts.get(it.normalizedName) ?? 0) > 1;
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
                </View>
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
  tagsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  groupedPill: { backgroundColor: "#F1F5F9", borderRadius: tokens.radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  groupedText: { fontSize: 10.5, fontWeight: "600", color: tokens.colors.text.secondary },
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
