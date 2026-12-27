import React, { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Tabs, useRouter } from "expo-router";
import {
  Home,
  ListChecks,
  Plus,
  QrCode,
  ReceiptText,
  Tag,
  TrendingUp,
  X,
} from "lucide-react-native";
import { tokens } from "../../presentation/theme/tokens";

export default function TabsLayout() {
  const router = useRouter();
  const [actionSheetOpen, setActionSheetOpen] = useState(false);

  return (
    <>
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
            tabBarIcon: ({ color, size }) => (
              <Home color={color} size={size - 2} />
            ),
          }}
        />
        <Tabs.Screen
          name="receipts"
          options={{
            title: "Notas",
            tabBarIcon: ({ color, size }) => (
              <ReceiptText color={color} size={size - 2} />
            ),
          }}
        />
        <Tabs.Screen
          name="scan"
          options={{
            title: "Contribuir",
            tabBarLabelStyle: {
              fontSize: 10.5,
              fontWeight: "700",
              color: tokens.colors.brand.primary,
            },
            tabBarIcon: () => (
              <View style={styles.qrFab}>
                <Plus color="#FFFFFF" size={24} />
              </View>
            ),
          }}
          listeners={{
            tabPress: (e) => {
              e.preventDefault();
              setActionSheetOpen(true);
            },
          }}
        />
        <Tabs.Screen
          name="compare"
          options={{
            title: "Comparar",
            tabBarIcon: ({ color, size }) => (
              <TrendingUp color={color} size={size - 2} />
            ),
          }}
        />
        <Tabs.Screen
          name="shopping-list"
          options={{
            title: "Lista",
            tabBarIcon: ({ color, size }) => (
              <ListChecks color={color} size={size - 2} />
            ),
          }}
        />
      </Tabs>

      <Modal
        visible={actionSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setActionSheetOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setActionSheetOpen(false)}
        >
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Adicionar ao NotaCerta</Text>
              <Pressable
                onPress={() => setActionSheetOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Fechar menu"
                hitSlop={8}
              >
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ler QR Code NFC-e"
              onPress={() => {
                setActionSheetOpen(false);
                router.push("/(tabs)/scan");
              }}
              style={styles.actionCard}
            >
              <View style={styles.actionIconBox}>
                <QrCode color={tokens.colors.brand.primary} size={22} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.actionTitle}>Ler QR Code NFC-e</Text>
                <Text style={styles.actionSub}>
                  Importe sua nota e contribua preços verificados automaticamente
                </Text>
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reportar Preço ou Promoção"
              onPress={() => {
                setActionSheetOpen(false);
                router.push("/report-price");
              }}
              style={styles.actionCard}
            >
              <View
                style={[
                  styles.actionIconBox,
                  { backgroundColor: tokens.colors.semantic.warningSoft },
                ]}
              >
                <Tag color={tokens.colors.semantic.warning} size={22} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.actionTitle}>
                  Reportar Preço / Promoção
                </Text>
                <Text style={styles.actionSub}>
                  Avise a comunidade direto da gôndola (foto opcional)
                </Text>
              </View>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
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
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(17, 28, 23, 0.5)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: tokens.colors.bg.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 12,
    paddingBottom: 28,
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sheetTitle: {
    fontSize: 16.5,
    fontWeight: "800",
    color: tokens.colors.text.primary,
  },
  actionCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  actionIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: tokens.colors.brand.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  actionTitle: {
    fontSize: 14.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  actionSub: {
    fontSize: 11.5,
    color: tokens.colors.text.secondary,
    lineHeight: 16,
  },
});
