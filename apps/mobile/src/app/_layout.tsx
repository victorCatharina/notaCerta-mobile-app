import React, { useEffect } from "react";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "../application/AuthContext";
import { DataProvider } from "../application/DataContext";
import { DraftReceiptProvider } from "../application/DraftReceiptContext";
import { SefazWebViewProvider } from "../application/SefazWebViewContext";
import { tokens } from "../presentation/theme/tokens";

function RootNavigator() {
  const { identity, isDemoMode, isAuthReady } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (!isAuthReady) return;
    const inAuthGroup = segments[0] === "(auth)";
    const hasAccess = Boolean(identity || isDemoMode);

    if (!hasAccess && !inAuthGroup) {
      router.replace("/(auth)/login");
    } else if (hasAccess && inAuthGroup) {
      router.replace("/(tabs)");
    }
  }, [identity, isDemoMode, isAuthReady, segments, router]);

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: tokens.colors.bg.canvas },
        }}
      >
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="receipt/draft" options={{ presentation: "card" }} />
        <Stack.Screen name="receipt/[id]" options={{ presentation: "card" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <SefazWebViewProvider>
          <DataProvider>
            <DraftReceiptProvider>
              <RootNavigator />
            </DraftReceiptProvider>
          </DataProvider>
        </SefazWebViewProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
