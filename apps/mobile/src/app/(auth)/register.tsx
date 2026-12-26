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
import { useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useAuth } from "../../application/AuthContext";
import { tokens } from "../../presentation/theme/tokens";

export default function RegisterScreen() {
  const router = useRouter();
  const { signUp } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    if (!email.trim() || password.length < 6) {
      Alert.alert(
        "Dados inválidos",
        "Informe um e-mail válido e senha com no mínimo 6 caracteres."
      );
      return;
    }
    setLoading(true);
    try {
      const res = await signUp(email, password, fullName);
      if (res.requiresEmailConfirmation) {
        router.push({
          pathname: "/(auth)/verify-otp",
          params: { email: email.trim(), sent: "1" },
        });
      }
    } catch (err) {
      Alert.alert(
        "Erro no cadastro",
        err instanceof Error ? err.message : "Não foi possível criar a conta."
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
        <Pressable onPress={() => router.back()} style={styles.backRow}>
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Criar Conta</Text>
        </Pressable>

        <View style={styles.form}>
          <Text style={styles.label}>Nome</Text>
          <TextInput
            value={fullName}
            onChangeText={setFullName}
            placeholder="Seu nome"
            placeholderTextColor={tokens.colors.text.muted}
            style={styles.input}
          />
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
          <Text style={styles.label}>Senha (mín. 6 caracteres)</Text>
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
            onPress={() => void handleRegister()}
            style={[styles.primaryBtn, loading && styles.disabled]}
          >
            <Text style={styles.primaryBtnText}>
              {loading ? "Criando..." : "Cadastrar"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  container: { flex: 1, padding: 24, gap: 20 },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 22, fontWeight: "800", color: tokens.colors.text.primary },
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
    marginTop: 8,
  },
  disabled: { opacity: 0.6 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
