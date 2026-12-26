import React, { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronLeft, MailCheck } from "lucide-react-native";
import { useAuth } from "../../application/AuthContext";
import { tokens } from "../../presentation/theme/tokens";

const OTP_LENGTH = 8;
const RESEND_COOLDOWN_SECONDS = 60;

function extractParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default function VerifyOtpScreen() {
  const router = useRouter();
  const { verifySignupOtp, resendSignupOtp } = useAuth();
  const params = useLocalSearchParams<{
    email?: string | string[];
    sent?: string | string[];
  }>();

  const initialEmail = extractParam(params.email).trim();
  const wasSent = extractParam(params.sent) === "1";

  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(wasSent ? RESEND_COOLDOWN_SECONDS : 0);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleCodeChange = (text: string) => {
    const sanitized = text.replace(/\D/g, "").slice(0, OTP_LENGTH);
    setCode(sanitized);
    if (errorMsg) setErrorMsg(null);
  };

  const handleVerify = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || code.length !== OTP_LENGTH || loading) return;

    setLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await verifySignupOtp(trimmedEmail, code);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Código inválido ou expirado."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMsg("Informe o e-mail para reenviar o código.");
      return;
    }
    if (cooldown > 0 || resending) return;

    setResending(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await resendSignupOtp(trimmedEmail);
      setStatusMsg("Novo código enviado para seu e-mail.");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Não foi possível reenviar o código."
      );
    } finally {
      setResending(false);
    }
  };

  const isSubmitDisabled = code.length !== OTP_LENGTH || !email.trim() || loading;
  const isResendDisabled = cooldown > 0 || resending || !email.trim();

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable onPress={() => router.back()} style={styles.backRow}>
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Confirmar E-mail</Text>
        </Pressable>

        <View style={styles.card}>
          <View style={styles.headerBlock}>
            <View style={styles.iconBox}>
              <MailCheck color={tokens.colors.brand.primary} size={24} />
            </View>
            {initialEmail ? (
              <Text style={styles.description}>
                Enviamos um código de 8 dígitos para{" "}
                <Text style={styles.emailHighlight}>{initialEmail}</Text>
              </Text>
            ) : (
              <Text style={styles.description}>
                Informe seu e-mail e digite o código de 8 dígitos enviado para
                ativar sua conta.
              </Text>
            )}
          </View>

          {!initialEmail && (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>E-mail</Text>
              <TextInput
                value={email}
                onChangeText={(text) => {
                  setEmail(text);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="seu@email.com"
                placeholderTextColor={tokens.colors.text.muted}
                keyboardType="email-address"
                autoCapitalize="none"
                style={styles.input}
              />
            </View>
          )}

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Código de 8 dígitos</Text>
            <Pressable
              onPress={() => inputRef.current?.focus()}
              style={styles.otpWrapper}
            >
              <View style={styles.otpRow}>
                {Array.from({ length: OTP_LENGTH }).map((_, index) => {
                  const char = code.charAt(index);
                  const isActive =
                    index === code.length ||
                    (code.length === OTP_LENGTH && index === OTP_LENGTH - 1);
                  const isFilled = char.length > 0;
                  return (
                    <View
                      key={index}
                      style={[
                        styles.otpBox,
                        isFilled && styles.otpBoxFilled,
                        isActive && styles.otpBoxActive,
                      ]}
                    >
                      <Text style={styles.otpDigit}>{char}</Text>
                    </View>
                  );
                })}
              </View>
              <TextInput
                ref={inputRef}
                value={code}
                onChangeText={handleCodeChange}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={OTP_LENGTH}
                caretHidden
                autoFocus={Boolean(initialEmail)}
                accessibilityLabel="Código de verificação de 8 dígitos"
                style={styles.hiddenInput}
              />
            </Pressable>
          </View>

          {errorMsg && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}

          {statusMsg && (
            <View style={styles.statusBanner}>
              <Text style={styles.statusText}>{statusMsg}</Text>
            </View>
          )}

          <Pressable
            disabled={isSubmitDisabled}
            onPress={() => void handleVerify()}
            style={[styles.primaryBtn, isSubmitDisabled && styles.disabled]}
          >
            <Text style={styles.primaryBtnText}>
              {loading ? "Confirmando..." : "Confirmar código"}
            </Text>
          </Pressable>

          <Pressable
            disabled={isResendDisabled}
            onPress={() => void handleResend()}
            style={[styles.secondaryBtn, isResendDisabled && styles.disabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {resending
                ? "Reenviando..."
                : cooldown > 0
                  ? `Reenviar código em ${cooldown}s`
                  : "Reenviar código"}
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
  card: {
    backgroundColor: tokens.colors.bg.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: tokens.colors.border.subtle,
    padding: 18,
    gap: 14,
  },
  headerBlock: { alignItems: "center", gap: 10 },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: tokens.colors.brand.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  description: {
    fontSize: 13.5,
    lineHeight: 20,
    color: tokens.colors.text.secondary,
    textAlign: "center",
  },
  emailHighlight: {
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  fieldGroup: { gap: 8 },
  label: {
    fontSize: 12,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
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
  otpWrapper: {
    position: "relative",
    justifyContent: "center",
  },
  otpRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 6,
  },
  otpBox: {
    flex: 1,
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: tokens.colors.border.subtle,
    backgroundColor: tokens.colors.bg.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  otpBoxFilled: {
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
  },
  otpBoxActive: {
    borderColor: tokens.colors.brand.primary,
    borderWidth: 2,
  },
  otpDigit: {
    fontSize: 18,
    fontWeight: "800",
    color: tokens.colors.text.primary,
  },
  hiddenInput: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.01,
  },
  errorBanner: {
    backgroundColor: tokens.colors.semantic.dangerSoft,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: {
    color: tokens.colors.semantic.danger,
    fontSize: 12.5,
    fontWeight: "600",
  },
  statusBanner: {
    backgroundColor: tokens.colors.semantic.successSoft,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  statusText: {
    color: tokens.colors.semantic.success,
    fontSize: 12.5,
    fontWeight: "600",
  },
  primaryBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 12,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtn: {
    backgroundColor: tokens.colors.brand.soft,
    borderRadius: 12,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: {
    color: tokens.colors.brand.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  disabled: { opacity: 0.55 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
