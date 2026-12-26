import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Receipt, Store } from "@notacerta/shared";
import { tokens } from "../theme/tokens";
import { formatCurrency, formatDateTime } from "../utils/format";

export function ReceiptCard({
  receipt,
  store,
  onPress,
}: {
  receipt: Receipt;
  store?: Store;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.card}>
      <View style={styles.left}>
        <Text style={styles.storeName} numberOfLines={1}>
          {store?.name ?? "Estabelecimento"}
        </Text>
        <Text style={styles.meta}>
          {formatDateTime(receipt.purchasedAt)} · {receipt.itemCount} itens
        </Text>
      </View>
      <Text style={styles.total}>{formatCurrency(receipt.totalAmount)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: tokens.colors.bg.surface,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: tokens.colors.border.subtle,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  left: { flex: 1, gap: 2 },
  storeName: { fontSize: 13, fontWeight: "700", color: tokens.colors.text.primary },
  meta: { fontSize: 11.5, fontWeight: "500", color: tokens.colors.text.secondary },
  total: { fontSize: 14, fontWeight: "700", color: tokens.colors.brand.primary },
});
