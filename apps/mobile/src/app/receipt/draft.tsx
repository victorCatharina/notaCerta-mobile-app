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
import { AlertTriangle, Check, ChevronLeft, Sparkles, Trash2, X } from "lucide-react-native";
import { CATEGORIES, CategoryName, DraftItem } from "@notacerta/shared";
import { useAppData } from "../../application/DataContext";
import { useDraftReceipt } from "../../application/DraftReceiptContext";
import { Card } from "../../presentation/components/Card";
import { CategoryBadge } from "../../presentation/components/CategoryBadge";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency, formatDateTime } from "../../presentation/utils/format";

export default function DraftReviewScreen() {
  const router = useRouter();
  const { confirmAndSaveDraft } = useAppData();
  const {
    activeDraft,
    updateDraftItemCategory,
    updateDraftItemName,
    clearDraft,
  } = useDraftReceipt();

  const [editingItem, setEditingItem] = useState<DraftItem | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [saving, setSaving] = useState(false);

  const nameCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of activeDraft?.draft.items ?? []) {
      map.set(it.normalizedName, (map.get(it.normalizedName) ?? 0) + 1);
    }
    return map;
  }, [activeDraft]);

  if (!activeDraft) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.emptyBox}>
          <Text style={styles.title}>Nenhum rascunho ativo</Text>
          <Pressable onPress={() => router.back()} style={styles.saveBtn}>
            <Text style={styles.saveBtnText}>Voltar</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const { draft, meta } = activeDraft;

  const efficiencySummary = meta.cacheHit
    ? "Nota carregada do cache global (0 tokens de IA)"
    : meta.aiItemsEnriched === 0
      ? `Extraído sem IA · ${meta.catalogCacheHits} itens do catálogo`
      : `${meta.aiItemsEnriched} novos via IA · ${meta.catalogCacheHits} do catálogo (${meta.estimatedTokens} tokens)`;

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const receiptId = await confirmAndSaveDraft(draft, meta.extractionMode);
      clearDraft();
      router.replace(`/receipt/${receiptId}`);
    } catch (err) {
      Alert.alert(
        "Erro ao salvar nota",
        err instanceof Error ? err.message : "Tente novamente."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    clearDraft();
    router.back();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable onPress={handleDiscard} style={styles.backRow}>
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Revisar Rascunho</Text>
        </Pressable>
        <Pressable onPress={handleDiscard} style={styles.discardBtn}>
          <Trash2 color={tokens.colors.semantic.danger} size={17} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <Card style={styles.storeCard}>
          <Text style={styles.storeName}>{draft.storeName}</Text>
          <Text style={styles.storeMeta}>
            CNPJ {draft.cnpj} · {formatDateTime(draft.purchasedAt)}
          </Text>
          <View style={styles.totalsRow}>
            <Text style={styles.itemsCount}>
              {draft.items.length} linhas extraídas
              {draft.discountAmount > 0
                ? ` · Desc. ${formatCurrency(draft.discountAmount)}`
                : ""}
            </Text>
            <Text style={styles.totalValue}>
              Total: {formatCurrency(draft.paidTotalAmount)}
            </Text>
          </View>
        </Card>

        <View style={styles.infoBanner}>
          <Sparkles color={tokens.colors.brand.primary} size={16} />
          <Text style={styles.infoBannerText}>{efficiencySummary}</Text>
        </View>

        {meta.hasTotalMismatch && (
          <View style={styles.warnBanner}>
            <AlertTriangle color={tokens.colors.semantic.warning} size={16} />
            <Text style={styles.warnBannerText}>
              A soma dos itens ({formatCurrency(draft.subtotalAmount)}) difere do total pago na nota. Confira descontos ou itens antes de confirmar.
            </Text>
          </View>
        )}

        <View style={styles.itemsList}>
          {draft.items.map((it) => {
            const isRepeated = (nameCounts.get(it.normalizedName) ?? 0) > 1;
            return (
              <Card key={it.lineIndex} style={styles.itemCard}>
                <View style={styles.itemTop}>
                  <View style={styles.itemLeft}>
                    <Text style={styles.itemName}>{it.cleanName}</Text>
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
                    onPress={() => {
                      setEditingItem(it);
                      setNameInput(it.cleanName);
                    }}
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

      <View style={styles.footer}>
        <Pressable
          disabled={saving}
          onPress={() => void handleConfirm()}
          style={[styles.saveBtn, saving && { opacity: 0.6 }]}
        >
          <Check color="#FFFFFF" size={18} />
          <Text style={styles.saveBtnText}>
            {saving
              ? "Salvando..."
              : `Confirmar e Salvar Nota (${formatCurrency(draft.paidTotalAmount)})`}
          </Text>
        </Pressable>
      </View>

      <Modal
        visible={editingItem !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Editar Item do Rascunho</Text>
              <Pressable onPress={() => setEditingItem(null)}>
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>
            <TextInput
              value={nameInput}
              onChangeText={(txt) => {
                setNameInput(txt);
                if (editingItem) updateDraftItemName(editingItem.lineIndex, txt);
              }}
              style={styles.nameInput}
              placeholder="Nome do produto"
            />
            <ScrollView style={{ maxHeight: 320 }}>
              <View style={styles.catOptions}>
                {CATEGORIES.map((cat) => {
                  const selected = editingItem?.category === cat;
                  const pal = tokens.colors.category[cat];
                  return (
                    <Pressable
                      key={cat}
                      onPress={() => {
                        if (!editingItem) return;
                        updateDraftItemCategory(editingItem.lineIndex, cat as CategoryName);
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
  emptyBox: { flex: 1, justifyContent: "center", alignItems: "center", gap: 12, padding: 24 },
  header: {
    paddingHorizontal: 16, paddingVertical: 10,
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
  },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 18, fontWeight: "800", color: tokens.colors.text.primary },
  discardBtn: {
    width: 34, height: 34, borderRadius: 10, backgroundColor: tokens.colors.semantic.dangerSoft,
    alignItems: "center", justifyContent: "center",
  },
  container: { padding: 16, gap: 10, paddingBottom: 24 },
  storeCard: { gap: 5 },
  storeName: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  storeMeta: { fontSize: 11.5, color: tokens.colors.text.secondary },
  totalsRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
  itemsCount: { fontSize: 12, fontWeight: "600", color: tokens.colors.text.secondary },
  totalValue: { fontSize: 15.5, fontWeight: "800", color: tokens.colors.brand.primary },
  infoBanner: {
    backgroundColor: tokens.colors.brand.soft, borderColor: tokens.colors.brand.border,
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9,
    flexDirection: "row", alignItems: "center", gap: 8,
  },
  infoBannerText: { flex: 1, fontSize: 11.5, fontWeight: "600", color: tokens.colors.brand.dark },
  warnBanner: {
    backgroundColor: tokens.colors.semantic.warningSoft, borderColor: "#FDE68A",
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9,
    flexDirection: "row", alignItems: "center", gap: 8,
  },
  warnBannerText: { flex: 1, fontSize: 11.5, fontWeight: "500", color: "#92400E" },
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
  footer: {
    backgroundColor: tokens.colors.bg.surface, borderTopColor: tokens.colors.border.subtle,
    borderTopWidth: 1, padding: 14,
  },
  saveBtn: {
    backgroundColor: tokens.colors.brand.primary, borderRadius: 14, height: 48,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16,
  },
  saveBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(17, 28, 23, 0.55)", justifyContent: "flex-end" },
  modalCard: { backgroundColor: tokens.colors.bg.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 12 },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  modalTitle: { fontSize: 16, fontWeight: "700", color: tokens.colors.text.primary },
  nameInput: {
    backgroundColor: tokens.colors.bg.canvas, borderColor: tokens.colors.border.subtle,
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 42, fontSize: 13.5, color: tokens.colors.text.primary,
  },
  catOptions: { gap: 8 },
  catOption: {
    borderWidth: 1, borderColor: tokens.colors.border.subtle, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 11, flexDirection: "row", justifyContent: "space-between", alignItems: "center",
  },
  catOptionLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  catOptionText: { fontSize: 13.5, fontWeight: "600", color: tokens.colors.text.primary },
});
