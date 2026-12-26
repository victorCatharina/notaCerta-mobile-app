import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CloudOff, RefreshCw } from "lucide-react-native";
import { tokens } from "../theme/tokens";

export function OfflineQueueBanner({
  count,
  onProcess,
}: {
  count: number;
  onProcess: () => void;
}) {
  if (count === 0) return null;

  return (
    <Pressable onPress={onProcess} style={styles.banner}>
      <View style={styles.left}>
        <CloudOff color={tokens.colors.semantic.warning} size={18} />
        <View style={styles.textCol}>
          <Text style={styles.title}>
            {count} {count === 1 ? "nota aguardando conexão" : "notas aguardando conexão"}
          </Text>
          <Text style={styles.sub}>Toque para extrair agora da fila offline</Text>
        </View>
      </View>
      <RefreshCw color={tokens.colors.semantic.warning} size={17} />
    </Pressable>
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
    justifyContent: "space-between",
    gap: 10,
  },
  left: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  textCol: { flex: 1, gap: 1 },
  title: { fontSize: 12.5, fontWeight: "700", color: "#92400E" },
  sub: { fontSize: 11, color: "#B45309" },
});
