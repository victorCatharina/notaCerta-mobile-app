import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { ChevronLeft, QrCode, Zap } from "lucide-react-native";
import { useAppData } from "../../application/DataContext";
import { useDraftReceipt } from "../../application/DraftReceiptContext";
import { NfceGatewayError } from "../../infrastructure/supabase/supabaseNfceGateway";
import { tokens } from "../../presentation/theme/tokens";

const SAMPLE_QR_URL =
  "https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=35261201707818000616656020000388901602079843|2|1|1|DEMO";

export default function ScanScreen() {
  const router = useRouter();
  const { extractToDraft } = useAppData();
  const { setDraft } = useDraftReceipt();
  const [permission, requestPermission] = useCameraPermissions();

  const [torch, setTorch] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [scannedLock, setScannedLock] = useState(false);

  const handleProcessPayload = async (
    payload: string,
    source: "qrcode" | "manual",
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await extractToDraft(payload, source);
      if (outcome.kind === "duplicate") {
        Alert.alert(
          "Nota já registrada",
          "Abrindo os itens dessa nota fiscal já salva.",
        );
        router.push(`/receipt/${outcome.receiptId}`);
        return;
      }
      if (outcome.kind === "queued") {
        Alert.alert(
          "Salvo na fila offline",
          "Sem conexão com a SEFAZ no momento. O cupom ficou guardado para extração automática quando a internet voltar.",
        );
        setScannedLock(false);
        setManualInput(payload);
        return;
      }
      setDraft(outcome.draft, outcome.meta);
      setScannedLock(false);
      router.push("/receipt/draft");
    } catch (err) {
      if (
        err instanceof NfceGatewayError &&
        err.code === "CLIENT_CANCELLED"
      ) {
        setScannedLock(false);
        return;
      }
      if (
        err instanceof NfceGatewayError &&
        err.code === "SEFAZ_CAPTCHA_REQUIRED"
      ) {
        Alert.alert(
          "CAPTCHA exigido pela SEFAZ",
          "O portal estadual solicitou verificação humana para este cupom. Tente novamente em instantes.",
        );
      } else if (
        err instanceof NfceGatewayError &&
        err.code === "SEFAZ_BLOCKED"
      ) {
        Alert.alert(
          "Consulta bloqueada pela SEFAZ",
          "O portal estadual bloqueou esta requisição no momento. Tente novamente em instantes ou por outra rede.",
        );
      } else {
        Alert.alert(
          "Não foi possível extrair a NFC-e",
          err instanceof Error ? err.message : "Chave ou URL inválida.",
        );
      }
      setScannedLock(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.cameraContainer}>
            <View style={styles.cameraTopBar}>
              <Pressable onPress={() => router.back()} style={styles.circleBtn}>
                <ChevronLeft color="#FFFFFF" size={20} />
              </Pressable>
              <Text style={styles.cameraTitle}>Ler Nota Fiscal</Text>
              <Pressable
                onPress={() => setTorch((t) => !t)}
                style={styles.circleBtn}
              >
                <Zap color={torch ? "#FACC15" : "#34D399"} size={18} />
              </Pressable>
            </View>

            <View style={styles.sefazBadge}>
              <Text style={styles.sefazBadgeText}>
                SEFAZ · Pipeline 4-Camadas
              </Text>
            </View>

            <View style={styles.viewfinderWrapper}>
              {permission?.granted ? (
                <CameraView
                  style={styles.cameraPreview}
                  facing="back"
                  enableTorch={torch}
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={({ data }) => {
                    if (scannedLock || !data) return;
                    setScannedLock(true);
                    void handleProcessPayload(data, "qrcode");
                  }}
                />
              ) : (
                <View style={styles.permissionBox}>
                  <QrCode color="#6EE7B7" size={56} />
                  <Text style={styles.permissionText}>
                    Permita o acesso à câmera para escanear o QR Code do cupom.
                  </Text>
                  <Pressable
                    onPress={() => void requestPermission()}
                    style={styles.permissionBtn}
                  >
                    <Text style={styles.permissionBtnText}>Ativar câmera</Text>
                  </Pressable>
                </View>
              )}
              <View pointerEvents="none" style={styles.viewfinderBorder} />
            </View>

            <Text style={styles.guideText}>
              Aponte a câmera para o QR Code impresso no cupom fiscal
            </Text>
          </View>

          <View style={styles.sheet}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>
              Ou informe a URL / chave de acesso
            </Text>
            <Text style={styles.sheetSub}>
              Cole a URL do QR Code SEFAZ ou informe os 44 dígitos da NFC-e
            </Text>

            <TextInput
              value={manualInput}
              onChangeText={setManualInput}
              placeholder="https://www.nfce.fazenda.sp.gov.br/... ou 44 dígitos"
              placeholderTextColor={tokens.colors.text.muted}
              style={styles.keyInput}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Pressable
              disabled={busy || manualInput.trim().length === 0}
              onPress={() => void handleProcessPayload(manualInput, "manual")}
              style={[
                styles.primaryBtn,
                (busy || manualInput.trim().length === 0) &&
                  styles.primaryBtnDisabled,
              ]}
            >
              <Text style={styles.primaryBtnText}>
                {busy ? "Consultando SEFAZ..." : "Extrair para Revisão"}
              </Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => void handleProcessPayload(SAMPLE_QR_URL, "qrcode")}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>
                Simular leitura de nota exemplo (Rascunho)
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.darkCamera },
  flex1: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: "space-between" },
  cameraContainer: { padding: 16, alignItems: "center", gap: 14 },
  cameraTopBar: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#1B2922",
    alignItems: "center",
    justifyContent: "center",
  },
  cameraTitle: { fontSize: 16, fontWeight: "700", color: "#FFFFFF" },
  sefazBadge: {
    backgroundColor: "#162A20",
    borderColor: "#264B38",
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  sefazBadgeText: { fontSize: 11, fontWeight: "600", color: "#6EE7B7" },
  viewfinderWrapper: {
    width: 224,
    height: 224,
    borderRadius: 24,
    overflow: "hidden",
    backgroundColor: "#112019",
    alignItems: "center",
    justifyContent: "center",
  },
  cameraPreview: { width: "100%", height: "100%" },
  viewfinderBorder: {
    position: "absolute",
    inset: 0,
    borderRadius: 24,
    borderWidth: 2.5,
    borderColor: "#34D399",
  },
  permissionBox: { padding: 18, alignItems: "center", gap: 10 },
  permissionText: { fontSize: 11.5, color: "#D1FAE5", textAlign: "center" },
  permissionBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  permissionBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  guideText: {
    fontSize: 12.5,
    color: "#D1FAE5",
    textAlign: "center",
    maxWidth: 280,
  },
  sheet: {
    backgroundColor: tokens.colors.bg.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 20,
    gap: 11,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#D4DDD8",
    alignSelf: "center",
    marginBottom: 4,
  },
  sheetTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  sheetSub: { fontSize: 12, color: tokens.colors.text.secondary },
  keyInput: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 46,
    fontSize: 12.5,
    color: tokens.colors.text.primary,
  },
  primaryBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 14,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnDisabled: { opacity: 0.55 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  secondaryBtn: {
    backgroundColor: tokens.colors.brand.soft,
    borderRadius: 12,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: {
    color: tokens.colors.brand.primary,
    fontSize: 12.5,
    fontWeight: "700",
  },
});
