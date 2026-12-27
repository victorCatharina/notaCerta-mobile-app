import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Check, Plus, X } from "lucide-react-native";
import {
  CommunityBestOfferDTO,
  formatGeoScopeNotice,
  optimizeShoppingList,
  optimizeShoppingListWithCommunity,
  UnitType,
} from "@notacerta/shared";
import { useAuth } from "../../application/AuthContext";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency } from "../../presentation/utils/format";

export default function ShoppingListScreen() {
  const { identity } = useAuth();
  const {
    shoppingList,
    items,
    receipts,
    stores,
    canonicalProducts,
    geoFilter,
    getCommunityBestOffersForList,
    toggleShoppingItem,
    addShoppingItem,
  } = useAppData();

  const [priceBasis, setPriceBasis] = useState<"community" | "personal">(
    identity ? "community" : "personal"
  );
  const effectivePriceBasis = identity ? priceBasis : "personal";
  const [communityOffers, setCommunityOffers] = useState<CommunityBestOfferDTO[]>(
    []
  );
  const [modalVisible, setModalVisible] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newQty, setNewQty] = useState("1");
  const [newUnit, setNewUnit] = useState<UnitType>("UN");

  const canonicalKeys = useMemo(
    () =>
      Array.from(
        new Set(
          shoppingList
            .map((li) => li.canonicalKey)
            .filter((k): k is string => Boolean(k))
        )
      ),
    [shoppingList]
  );

  useEffect(() => {
    if (!identity || effectivePriceBasis !== "community" || canonicalKeys.length === 0) {
      return;
    }
    let cancelled = false;
    void getCommunityBestOffersForList(canonicalKeys)
      .then((offers) => {
        if (!cancelled) setCommunityOffers(offers);
      })
      .catch(() => {
        if (!cancelled) setCommunityOffers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [canonicalKeys, effectivePriceBasis, getCommunityBestOffersForList, identity]);

  const plan = useMemo(
    () =>
      effectivePriceBasis === "community" && identity
        ? optimizeShoppingListWithCommunity(
            shoppingList,
            communityOffers,
            items,
            receipts,
            stores,
            canonicalProducts
          )
        : optimizeShoppingList(
            shoppingList,
            items,
            receipts,
            stores,
            canonicalProducts
          ),
    [
      canonicalProducts,
      communityOffers,
      effectivePriceBasis,
      identity,
      items,
      receipts,
      shoppingList,
      stores,
    ]
  );

  const scopeNotice = useMemo(() => {
    if (effectivePriceBasis !== "community" || communityOffers.length === 0) return null;
    return formatGeoScopeNotice(
      communityOffers[0]!.scopeApplied,
      geoFilter.radiusKm,
      geoFilter.city,
      geoFilter.uf
    );
  }, [communityOffers, effectivePriceBasis, geoFilter.city, geoFilter.radiusKm, geoFilter.uf]);

  const handleAdd = async () => {
    const label = newLabel.trim();
    if (!label) return;
    const qty = Number(newQty.replace(",", ".")) || 1;
    await addShoppingItem({ label, quantity: qty, unit: newUnit });
    setNewLabel("");
    setNewQty("1");
    setModalVisible(false);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.title}>Lista Inteligente</Text>
          <Pressable onPress={() => setModalVisible(true)} style={styles.addBtn}>
            <Plus color="#FFFFFF" size={15} />
            <Text style={styles.addBtnText}>Item</Text>
          </Pressable>
        </View>

        {identity && (
          <View style={styles.basisRow}>
            <Pressable
              onPress={() => setPriceBasis("community")}
              accessibilityRole="button"
              accessibilityState={{ selected: effectivePriceBasis === "community" }}
              style={[
                styles.basisBtn,
                effectivePriceBasis === "community" && styles.basisBtnActive,
              ]}
            >
              <Text
                style={[
                  styles.basisBtnText,
                  effectivePriceBasis === "community" && styles.basisBtnTextActive,
                ]}
              >
                Comunidade na região
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setPriceBasis("personal")}
              accessibilityRole="button"
              accessibilityState={{ selected: effectivePriceBasis === "personal" }}
              style={[
                styles.basisBtn,
                effectivePriceBasis === "personal" && styles.basisBtnActive,
              ]}
            >
              <Text
                style={[
                  styles.basisBtnText,
                  effectivePriceBasis === "personal" && styles.basisBtnTextActive,
                ]}
              >
                Meu histórico
              </Text>
            </Pressable>
          </View>
        )}

        {scopeNotice && (
          <View style={styles.scopeBanner}>
            <Text style={styles.scopeBannerText}>{scopeNotice}</Text>
          </View>
        )}

        <View style={styles.optBanner}>
          <View style={styles.optLeft}>
            <Text style={styles.optTitle}>Total estimado: {formatCurrency(plan.estimatedTotal)}</Text>
            <Text style={styles.optSub}>
              {effectivePriceBasis === "community" && identity
                ? "Priorizando preços comunitários da região (fallback no seu histórico)"
                : "Dividido pelo menor preço histórico por mercado"}
            </Text>
          </View>
          {plan.estimatedSavings > 0 && (
            <View style={styles.savingPill}>
              <Text style={styles.savingPillText}>-{formatCurrency(plan.estimatedSavings)}</Text>
            </View>
          )}
        </View>

        {plan.groups.map((group) => (
          <View key={group.storeId} style={styles.groupBlock}>
            <View style={styles.groupHeader}>
              <Text style={styles.groupTitle}>Melhor no {group.storeShortName}</Text>
              <Text style={styles.groupSubtotal}>Est. {formatCurrency(group.subtotal)}</Text>
            </View>
            <Card style={styles.groupCard}>
              {group.items.map((li) => (
                <Pressable key={li.id} onPress={() => void toggleShoppingItem(li.id)} style={styles.itemRow}>
                  <View style={[styles.checkbox, li.checked && styles.checkboxChecked]}>
                    {li.checked && <Check color="#FFFFFF" size={13} />}
                  </View>
                  <View style={styles.itemLeft}>
                    <Text style={[styles.itemLabel, li.checked && styles.itemLabelChecked]}>
                      {li.label} ({String(li.quantity).replace(".", ",")} {li.unit})
                    </Text>
                    <Text style={styles.itemNote}>
                      {li.checked ? "No carrinho · " : ""}
                      {li.note}
                    </Text>
                  </View>
                  <Text style={[styles.itemPrice, li.checked && styles.itemPriceChecked]}>
                    {formatCurrency(li.estimatedTotal)}
                  </Text>
                </Pressable>
              ))}
            </Card>
          </View>
        ))}

        <View style={styles.cartSummary}>
          <Text style={styles.cartSummaryLeft}>
            {plan.checkedCount} de {plan.totalCount} itens no carrinho
          </Text>
          <Text style={styles.cartSummaryRight}>
            {formatCurrency(plan.checkedTotal)} / {formatCurrency(plan.estimatedTotal)}
          </Text>
        </View>
      </ScrollView>

      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Adicionar à Lista</Text>
              <Pressable onPress={() => setModalVisible(false)}>
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>
            <TextInput
              value={newLabel}
              onChangeText={setNewLabel}
              placeholder="Ex.: Cebola, Leite 1L, Arroz..."
              placeholderTextColor={tokens.colors.text.muted}
              style={styles.input}
            />
            <View style={styles.qtyRow}>
              <TextInput
                value={newQty}
                onChangeText={setNewQty}
                keyboardType="decimal-pad"
                placeholder="Qtd"
                style={[styles.input, styles.qtyInput]}
              />
              {(["UN", "KG", "L"] as const).map((u) => (
                <Pressable
                  key={u}
                  onPress={() => setNewUnit(u)}
                  style={[styles.unitBtn, newUnit === u && styles.unitBtnActive]}
                >
                  <Text style={[styles.unitBtnText, newUnit === u && styles.unitBtnTextActive]}>{u}</Text>
                </Pressable>
              ))}
            </View>
            <Pressable onPress={() => void handleAdd()} style={styles.saveBtn}>
              <Text style={styles.saveBtnText}>Adicionar Item</Text>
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
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 22, fontWeight: "800", color: tokens.colors.text.primary },
  addBtn: {
    flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: tokens.colors.brand.primary,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7,
  },
  addBtnText: { color: "#FFFFFF", fontSize: 12.5, fontWeight: "700" },
  optBanner: {
    backgroundColor: tokens.colors.brand.soft, borderColor: tokens.colors.brand.border, borderWidth: 1,
    borderRadius: 16, padding: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10,
  },
  optLeft: { flex: 1, gap: 2 },
  optTitle: { fontSize: 15, fontWeight: "700", color: tokens.colors.brand.dark },
  optSub: { fontSize: 11.5, color: tokens.colors.text.secondary },
  savingPill: { backgroundColor: tokens.colors.semantic.successSoft, borderRadius: tokens.radius.full, paddingHorizontal: 10, paddingVertical: 5 },
  savingPillText: { fontSize: 12, fontWeight: "700", color: tokens.colors.semantic.success },
  groupBlock: { gap: 8 },
  groupHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  groupTitle: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  groupSubtotal: { fontSize: 12.5, fontWeight: "700", color: tokens.colors.brand.primary },
  groupCard: { gap: 12 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  checkbox: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: tokens.colors.border.input,
    backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center",
  },
  checkboxChecked: { backgroundColor: tokens.colors.brand.primary, borderColor: tokens.colors.brand.primary },
  itemLeft: { flex: 1, gap: 1 },
  itemLabel: { fontSize: 12.5, fontWeight: "600", color: tokens.colors.text.primary },
  itemLabelChecked: { color: tokens.colors.text.muted, textDecorationLine: "line-through" },
  itemNote: { fontSize: 10.5, color: tokens.colors.text.muted },
  itemPrice: { fontSize: 12.5, fontWeight: "700", color: tokens.colors.text.primary },
  itemPriceChecked: { color: tokens.colors.text.muted },
  cartSummary: {
    backgroundColor: tokens.colors.brand.dark, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
  },
  cartSummaryLeft: { fontSize: 12, fontWeight: "600", color: tokens.colors.brand.mintText },
  cartSummaryRight: { fontSize: 13, fontWeight: "700", color: "#FFFFFF" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(17, 28, 23, 0.55)", justifyContent: "center", padding: 20 },
  modalCard: { backgroundColor: tokens.colors.bg.surface, borderRadius: 20, padding: 20, gap: 12 },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  modalTitle: { fontSize: 16, fontWeight: "700", color: tokens.colors.text.primary },
  input: {
    backgroundColor: tokens.colors.bg.canvas, borderColor: tokens.colors.border.subtle, borderWidth: 1,
    borderRadius: 12, paddingHorizontal: 12, height: 44, fontSize: 13.5, color: tokens.colors.text.primary,
  },
  qtyRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  qtyInput: { flex: 1 },
  unitBtn: { borderWidth: 1, borderColor: tokens.colors.border.subtle, borderRadius: 10, paddingHorizontal: 12, height: 44, justifyContent: "center" },
  unitBtnActive: { backgroundColor: tokens.colors.brand.primary, borderColor: tokens.colors.brand.primary },
  unitBtnText: { fontSize: 12.5, fontWeight: "700", color: tokens.colors.text.secondary },
  unitBtnTextActive: { color: "#FFFFFF" },
  saveBtn: { backgroundColor: tokens.colors.brand.primary, borderRadius: 12, height: 46, alignItems: "center", justifyContent: "center" },
  saveBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  basisRow: { flexDirection: "row", gap: 8 },
  basisBtn: {
    flex: 1, borderWidth: 1, borderColor: tokens.colors.border.subtle,
    backgroundColor: tokens.colors.bg.surface, borderRadius: 10, paddingVertical: 8, alignItems: "center",
  },
  basisBtnActive: { backgroundColor: tokens.colors.brand.soft, borderColor: tokens.colors.brand.primary },
  basisBtnText: { fontSize: 12, fontWeight: "700", color: tokens.colors.text.secondary },
  basisBtnTextActive: { color: tokens.colors.brand.primary },
  scopeBanner: {
    backgroundColor: tokens.colors.semantic.warningSoft, borderRadius: 10,
    paddingHorizontal: 10, paddingVertical: 6,
  },
  scopeBannerText: { fontSize: 11, fontWeight: "600", color: "#92400E" },
});
