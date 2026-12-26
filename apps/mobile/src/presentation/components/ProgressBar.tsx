import React from "react";
import { StyleSheet, View } from "react-native";
import { tokens } from "../theme/tokens";

export function ProgressBar({
  percentage,
  color,
}: {
  percentage: number;
  color: string;
}) {
  const clamped = Math.max(4, Math.min(100, percentage));
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${clamped}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 6,
    width: "100%",
    backgroundColor: tokens.colors.bg.surfaceMuted,
    borderRadius: 3,
    overflow: "hidden",
  },
  fill: { height: 6, borderRadius: 3 },
});
