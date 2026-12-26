import React from "react";
import { StyleSheet, View } from "react-native";
import { Tabs } from "expo-router";
import {
  Home,
  ListChecks,
  QrCode,
  ReceiptText,
  TrendingUp,
} from "lucide-react-native";
import { tokens } from "../../presentation/theme/tokens";

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: tokens.colors.brand.primary,
        tabBarInactiveTintColor: tokens.colors.text.muted,
        tabBarStyle: {
          backgroundColor: tokens.colors.bg.surface,
          borderTopColor: tokens.colors.border.subtle,
          borderTopWidth: 1,
          height: 68,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 10.5, fontWeight: "600" },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Início",
          tabBarIcon: ({ color, size }) => <Home color={color} size={size - 2} />,
        }}
      />
      <Tabs.Screen
        name="receipts"
        options={{
          title: "Notas",
          tabBarIcon: ({ color, size }) => <ReceiptText color={color} size={size - 2} />,
        }}
      />
      <Tabs.Screen
        name="scan"
        options={{
          title: "Ler NFC-e",
          tabBarLabelStyle: {
            fontSize: 10.5,
            fontWeight: "700",
            color: tokens.colors.brand.primary,
          },
          tabBarIcon: () => (
            <View style={styles.qrFab}>
              <QrCode color="#FFFFFF" size={22} />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="compare"
        options={{
          title: "Comparar",
          tabBarIcon: ({ color, size }) => <TrendingUp color={color} size={size - 2} />,
        }}
      />
      <Tabs.Screen
        name="shopping-list"
        options={{
          title: "Lista",
          tabBarIcon: ({ color, size }) => <ListChecks color={color} size={size - 2} />,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  qrFab: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: tokens.colors.brand.primary,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -14,
    shadowColor: tokens.colors.brand.dark,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
});
