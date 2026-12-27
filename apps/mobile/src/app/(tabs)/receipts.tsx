import React, { useMemo, useState } from "react";
import {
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
  toComprasMercadoCsv,
} from "@notacerta/shared";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { CategoryBadge } from "../../presentation/components/CategoryBadge";
import { tokens } from "../../presentation/theme/tokens";
import {
  formatCurrency,
  formatDateTime,
} from "../../presentation/utils/format";

export default function ReceiptsHistoryScreen() {
  const router = useRouter();
  const { stores, receipts, items } = useAppData();

  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"receipts" | "items">("receipts");
  const [selectedCategory, setSelectedCategory] = useState<
    CategoryName | "Todas"
  >("Todas");
  const [csvPreview, setCsvPreview] = useState<string | null>(null);

  const storeMap = useMemo(
    () => new Map(stores.map((s) => [s.id, s])),
    [stores],
  );
  const receiptMap = useMemo(
    () => new Map(receipts.map((r) => [r.id, r])),
    [receipts],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (selectedCategory !== "Todas" && it.category !== selectedCategory)
        return false;
      if (!q) return true;
      const rec = receiptMap.get(it.receiptId);
      const st = rec ? storeMap.get(rec.storeId) : undefined;
      return (
        (it.cleanName || it.rawName).toLowerCase().includes(q) ||
        (st?.name.toLowerCase().includes(q) ?? false) ||
        (st?.cnpj.includes(q) ?? false)
      );
    });
  }, [items, query, selectedCategory, receiptMap, storeMap]);

  const filteredReceipts = useMemo(() => {
    const ids = new Set(filteredItems.map((it) => it.receiptId));
    return receipts.filter((r) => ids.has(r.id));
  }, [receipts, filteredItems]);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.title}>Histórico</Text>
          <Pressable
            onPress={() =>
              setCsvPreview(toComprasMercadoCsv(receipts, items, stores))
            }
            style={styles.exportBtn}
          >
            <Download color={tokens.colors.brand.primary} size={15} />
            <Text style={styles.exportBtnText}>Baixar CSV</Text>
          </Pressable>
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
              Por Nota ({filteredReceipts.length})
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
              Por Item ({filteredItems.length})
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

        {mode === "receipts" ? (
          <View style={styles.list}>
            {filteredReceipts.map((receipt) => {
              const store = storeMap.get(receipt.storeId);
              const recItems = filteredItems
                .filter((it) => it.receiptId === receipt.id)
                .slice(0, 3);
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
            {filteredItems.map((it) => {
              const rec = receiptMap.get(it.receiptId);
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
      </ScrollView>

      <Modal
        visible={csvPreview !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setCsvPreview(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Exportação CSV</Text>
              <Pressable onPress={() => setCsvPreview(null)}>
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>
            <Text style={styles.modalSub}>{items.length} linhas geradas.</Text>
            <ScrollView style={styles.csvBox}>
              <Text style={styles.csvMono}>{csvPreview}</Text>
            </ScrollView>
            <Pressable
              onPress={() => {
                setCsvPreview(null);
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
