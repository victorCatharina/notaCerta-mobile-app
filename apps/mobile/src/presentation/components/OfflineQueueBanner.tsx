import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CloudOff, RefreshCw, X } from "lucide-react-native";
import { tokens } from "../theme/tokens";

export function OfflineQueueBanner({
  count,
  onProcess,
  onDismiss,
}: {
  count: number;
  onProcess: () => void;
  onDismiss: () => void;
}) {
  if (count === 0) return null;

  return (
    <View style={styles.banner}>
      <Pressable
        onPress={onProcess}
        accessibilityRole="button"
        accessibilityLabel={
          count === 1 ? "Extrair nota pendente" : "Extrair notas pendentes"
        }
        style={({ pressed }) => [styles.mainAction, pressed && styles.pressed]}
      >
        <View style={styles.left}>
          <CloudOff color={tokens.colors.semantic.warning} size={18} />
          <View style={styles.textCol}>
            <Text style={styles.title}>
              {count} {count === 1 ? "nota pendente" : "notas pendentes"}
            </Text>
            <Text style={styles.sub}>
              {count === 1 ? "Extrair nota" : "Extrair notas"}
            </Text>
          </View>
        </View>
        <RefreshCw color={tokens.colors.semantic.warning} size={17} />
      </Pressable>
      <Pressable
        onPress={onDismiss}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={
          count === 1 ? "Ignorar nota pendente" : "Ignorar notas pendentes"
        }
        style={({ pressed }) => [styles.dismissBtn, pressed && styles.pressed]}
      >
        <X color="#92400E" size={13} />
        <Text style={styles.dismissText}>Ignorar</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: tokens.colors.semantic.warningSoft,
    borderColor: "#FDE68A",
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  mainAction: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  left: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  textCol: { flex: 1, gap: 1 },
  title: { fontSize: 12.5, fontWeight: "700", color: "#92400E" },
  sub: { fontSize: 11, color: "#B45309" },
  dismissBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FDE68A",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  dismissText: { fontSize: 11, fontWeight: "700", color: "#92400E" },
  pressed: { opacity: 0.7 },
});
