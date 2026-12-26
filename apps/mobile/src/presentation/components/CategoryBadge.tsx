import React from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { CategoryName } from "@notacerta/shared";
import { tokens } from "../theme/tokens";

export function CategoryBadge({
  category,
  onPress,
  showCaret = false,
}: {
  category: CategoryName;
  onPress?: () => void;
  showCaret?: boolean;
}) {
  const palette = tokens.colors.category[category] ?? tokens.colors.category.Outros;

  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      style={[styles.badge, { backgroundColor: palette.soft }]}
    >
      <Text style={[styles.label, { color: palette.color }]}>
        {category}
        {showCaret ? " ▾" : ""}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    borderRadius: tokens.radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  label: { fontSize: 11, fontWeight: "600" },
});
