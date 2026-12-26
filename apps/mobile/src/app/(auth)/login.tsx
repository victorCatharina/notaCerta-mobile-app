import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Link, useRouter } from "expo-router";
import { ReceiptText } from "lucide-react-native";
import { useAuth } from "../../application/AuthContext";
import { EmailNotConfirmedError } from "../../domain/ports/IAuthService";
import { tokens } from "../../presentation/theme/tokens";

export default function LoginScreen() {
  const router = useRouter();
  const { signIn, enterDemoMode } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);

  const handleLogin = async () => {
    if (!email.trim() || !password) {
      Alert.alert("Campos obrigatórios", "Informe seu e-mail e senha.");
      return;
    }
    setLoading(true);
    setUnconfirmedEmail(null);
    try {
      await signIn(email, password);
    } catch (err) {
      if (err instanceof EmailNotConfirmedError) {
        setUnconfirmedEmail(email.trim());
      }
      Alert.alert(
        "Erro ao entrar",
        err instanceof Error ? err.message : "Credenciais inválidas."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.brandBlock}>
          <View style={styles.logoBox}>
            <ReceiptText color="#FFFFFF" size={26} />
          </View>
          <Text style={styles.title}>NotaCerta</Text>
          <Text style={styles.subtitle}>
            Leia seus cupons NFC-e, compare preços e economize nas próximas compras.
          </Text>
        </View>

        <View style={styles.form}>
          <Text style={styles.label}>E-mail</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="seu@email.com"
            placeholderTextColor={tokens.colors.text.muted}
            keyboardType="email-address"
            autoCapitalize="none"
            style={styles.input}
          />

          <Text style={styles.label}>Senha</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            placeholderTextColor={tokens.colors.text.muted}
            secureTextEntry
            style={styles.input}
          />

          <Pressable
            disabled={loading}
            onPress={() => void handleLogin()}
            style={[styles.primaryBtn, loading && styles.disabled]}
          >
            <Text style={styles.primaryBtnText}>
              {loading ? "Entrando..." : "Entrar com Supabase"}
            </Text>
          </Pressable>

          {unconfirmedEmail && (
            <View style={styles.unconfirmedBanner}>
              <Text style={styles.unconfirmedText}>
                O e-mail {unconfirmedEmail} ainda aguarda confirmação.
              </Text>
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: "/(auth)/verify-otp",
                    params: { email: unconfirmedEmail },
                  })
                }
                style={styles.unconfirmedBtn}
              >
                <Text style={styles.unconfirmedBtnText}>
                  Inserir código de 8 dígitos
                </Text>
              </Pressable>
            </View>
          )}

          <Pressable onPress={enterDemoMode} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>
              Explorar em Modo Demo Offline (42 itens)
            </Text>
          </Pressable>
        </View>

        <View style={styles.footerRow}>
          <Text style={styles.footerText}>Ainda não tem conta? </Text>
          <Link href="/(auth)/register" style={styles.footerLink}>
            Criar conta
          </Link>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  container: { flex: 1, padding: 24, justifyContent: "center", gap: 24 },
  brandBlock: { alignItems: "center", gap: 8 },
  logoBox: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: tokens.colors.brand.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 26, fontWeight: "800", color: tokens.colors.text.primary },
  subtitle: {
    fontSize: 13,
    color: tokens.colors.text.secondary,
    textAlign: "center",
    maxWidth: 300,
  },
  form: {
    backgroundColor: tokens.colors.bg.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: tokens.colors.border.subtle,
    padding: 18,
    gap: 10,
  },
  label: { fontSize: 12, fontWeight: "600", color: tokens.colors.text.secondary },
  input: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 46,
    fontSize: 14,
    color: tokens.colors.text.primary,
  },
  primaryBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 12,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  disabled: { opacity: 0.6 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  secondaryBtn: {
    backgroundColor: tokens.colors.brand.soft,
    borderRadius: 12,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: {
    color: tokens.colors.brand.primary,
    fontSize: 12.5,
    fontWeight: "700",
  },
  unconfirmedBanner: {
    backgroundColor: tokens.colors.semantic.warningSoft,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  unconfirmedText: {
    color: tokens.colors.text.primary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  unconfirmedBtn: {
    backgroundColor: tokens.colors.bg.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: tokens.colors.brand.border,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  unconfirmedBtnText: {
    color: tokens.colors.brand.primary,
    fontSize: 12.5,
    fontWeight: "700",
  },
  footerRow: { flexDirection: "row", justifyContent: "center" },
  footerText: { fontSize: 13, color: tokens.colors.text.secondary },
  footerLink: { fontSize: 13, fontWeight: "700", color: tokens.colors.brand.primary },
});
