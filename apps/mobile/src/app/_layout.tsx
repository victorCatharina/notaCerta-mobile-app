import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ErrorBoundaryProps, Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { scrubSensitiveText } from "@notacerta/shared";
import { AuthProvider, useAuth } from "../application/AuthContext";
import { DataProvider } from "../application/DataContext";
import { DraftReceiptProvider } from "../application/DraftReceiptContext";
import { SefazWebViewProvider } from "../application/SefazWebViewContext";
import {
  initSentry,
  wrapWithSentry,
} from "../infrastructure/telemetry/sentryConfig";
import { telemetry } from "../infrastructure/telemetry/telemetryService";
import { tokens } from "../presentation/theme/tokens";

initSentry();

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    telemetry.captureException(error, {
      area: "error_boundary",
      severity: "fatal",
      eventName: "app_error_boundary",
    });
  }, [error]);

  return (
    <SafeAreaProvider>
      <View style={ebStyles.container}>
        <Text style={ebStyles.title}>Algo deu errado</Text>
        <Text style={ebStyles.message}>
          {__DEV__
            ? scrubSensitiveText(error.message)
            : "Ocorreu um erro inesperado. Seus dados salvos localmente continuam seguros."}
        </Text>
        <Pressable onPress={retry} style={ebStyles.button}>
          <Text style={ebStyles.buttonText}>Tentar novamente</Text>
        </Pressable>
      </View>
    </SafeAreaProvider>
  );
}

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
        <Stack.Screen name="report-price" options={{ presentation: "card" }} />
        <Stack.Screen name="settings" options={{ presentation: "card" }} />
      </Stack>
    </>
  );
}

function RootLayout() {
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

export default wrapWithSentry(RootLayout);

const ebStyles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    gap: 12,
    backgroundColor: tokens.colors.bg.canvas,
  },
  title: {
    fontSize: 20,
    fontWeight: "800",
    color: tokens.colors.text.primary,
  },
  message: {
    fontSize: 13.5,
    color: tokens.colors.text.secondary,
    textAlign: "center",
    lineHeight: 20,
  },
  button: {
    marginTop: 8,
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});
