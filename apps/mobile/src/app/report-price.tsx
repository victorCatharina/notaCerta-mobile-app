import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import {
  Camera,
  Check,
  ChevronLeft,
  MapPin,
  Search,
  Store,
  Tag,
  X,
} from "lucide-react-native";
import {
  CommunityCatalogItemDTO,
  formatDistanceKm,
  NearbyStoreDTO,
  OcrLabelCandidateDTO,
  UNITS,
  UnitType,
} from "@notacerta/shared";
import { useAuth } from "../application/AuthContext";
import { useAppData } from "../application/DataContext";
import { ReportPriceGatewayError } from "../infrastructure/supabase/supabaseCommunityGateway";
import { Card } from "../presentation/components/Card";
import { tokens } from "../presentation/theme/tokens";
import { formatCurrency } from "../presentation/utils/format";

export default function ReportPriceScreen() {
  const router = useRouter();
  const { identity } = useAuth();
  const {
    userCoords,
    requestUserLocation,
    getNearbyStores,
    getCommunityCatalog,
    ocrPriceLabel,
    submitCommunityPriceReport,
  } = useAppData();

  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Store
  const [storeQuery, setStoreQuery] = useState("");
  const [stores, setStores] = useState<NearbyStoreDTO[]>([]);
  const [storesLoading, setStoresLoading] = useState(false);
  const [selectedStore, setSelectedStore] = useState<NearbyStoreDTO | null>(null);

  // Step 2: Product (+ optional OCR)
  const [productQuery, setProductQuery] = useState("");
  const [catalog, setCatalog] = useState<CommunityCatalogItemDTO[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [selectedCanonicalKey, setSelectedCanonicalKey] = useState("");
  const [selectedVariantKey, setSelectedVariantKey] = useState<string | null>(null);
  const [selectedProductLabel, setSelectedProductLabel] = useState("");
  const [ocrCandidates, setOcrCandidates] = useState<OcrLabelCandidateDTO[]>([]);
  const [hasLabelPhoto, setHasLabelPhoto] = useState(false);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);

  // Step 3: Price
  const [priceInput, setPriceInput] = useState("");
  const [unit, setUnit] = useState<UnitType>("UN");
  const [isPromo, setIsPromo] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!identity) return;
    const timer = setTimeout(() => {
      setStoresLoading(true);
      void getNearbyStores(storeQuery)
        .then(setStores)
        .catch(() => setStores([]))
        .finally(() => setStoresLoading(false));
    }, 200);
    return () => clearTimeout(timer);
  }, [getNearbyStores, identity, storeQuery]);

  useEffect(() => {
    if (!identity || step !== 2) return;
    const timer = setTimeout(() => {
      setCatalogLoading(true);
      void getCommunityCatalog(productQuery, 20)
        .then(setCatalog)
        .catch(() => setCatalog([]))
        .finally(() => setCatalogLoading(false));
    }, 200);
    return () => clearTimeout(timer);
  }, [getCommunityCatalog, identity, productQuery, step]);

  const handleOpenCamera = async () => {
    if (!permission?.granted) {
      const asked = await requestPermission();
      if (!asked.granted) {
        Alert.alert(
          "Permissão necessária",
          "Permita o uso da câmera para fotografar a etiqueta de preço."
        );
        return;
      }
    }
    setCameraOpen(true);
  };

  const handleCaptureLabel = async () => {
    if (!cameraRef.current || ocrLoading) return;
    setOcrLoading(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.5,
      });
      if (!photo?.base64) {
        Alert.alert("Erro", "Não foi possível capturar a imagem.");
        return;
      }
      setCameraOpen(false);
      const ocr = await ocrPriceLabel({
        mode: "ocr_label",
        imageBase64: photo.base64,
        mimeType: "image/jpeg",
      });
      setHasLabelPhoto(true);
      if (ocr.detectedUnitPrice != null) {
        setPriceInput(ocr.detectedUnitPrice.toFixed(2).replace(".", ","));
      }
      if (ocr.detectedUnit) {
        setUnit(ocr.detectedUnit);
      }
      setIsPromo(ocr.isPromoLabel);
      if (ocr.detectedProductName) {
        setProductQuery(ocr.detectedProductName);
      }
      setOcrCandidates(ocr.matchedCandidates);
      if (ocr.matchedCandidates[0]) {
        const first = ocr.matchedCandidates[0];
        setSelectedCanonicalKey(first.canonicalKey);
        setSelectedVariantKey(first.variantKey);
        setSelectedProductLabel(
          first.variantDisplayName || first.canonicalDisplayName
        );
      }
    } catch (err) {
      Alert.alert(
        "Falha na leitura",
        err instanceof Error ? err.message : "Tente selecionar o produto manualmente."
      );
    } finally {
      setOcrLoading(false);
    }
  };

  const submitReport = async (confirmOutlier: boolean) => {
    if (!selectedStore || !selectedCanonicalKey) return;
    const parsedPrice = Number(priceInput.replace(",", "."));
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      Alert.alert("Preço inválido", "Informe um preço unitário maior que zero.");
      return;
    }

    setSubmitting(true);
    try {
      await submitCommunityPriceReport({
        mode: "submit",
        communityStoreId: selectedStore.id,
        canonicalKey: selectedCanonicalKey,
        variantKey: selectedVariantKey,
        unit,
        unitPrice: parsedPrice,
        isPromo,
        hasLabelPhoto,
        confirmOutlier,
      });
      Alert.alert(
        "Preço publicado!",
        hasLabelPhoto
          ? "Obrigado! Seu reporte ficará ativo por 72h (ou mais com confirmações da comunidade)."
          : "Obrigado! Seu reporte ficará ativo por 48h (ou mais com confirmações da comunidade).",
        [{ text: "OK", onPress: () => router.back() }]
      );
    } catch (err) {
      if (
        err instanceof ReportPriceGatewayError &&
        err.code === "OUTLIER_CONFIRMATION_REQUIRED"
      ) {
        const refText =
          err.medianPrice != null
            ? `Mediana recente: ${formatCurrency(err.medianPrice)}.`
            : "";
        Alert.alert(
          "Preço fora da curva",
          `${err.message} ${refText}`.trim(),
          [
            { text: "Revisar valor", style: "cancel" },
            {
              text: "Confirmar mesmo assim",
              onPress: () => {
                void submitReport(true);
              },
            },
          ]
        );
      } else {
        Alert.alert(
          "Não foi possível publicar",
          err instanceof Error ? err.message : "Tente novamente."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!identity) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.centerBox}>
          <Text style={styles.title}>Entre para reportar preços</Text>
          <Text style={styles.helperText}>
            O reporte comunitário requer uma conta autenticada para evitar spam.
          </Text>
          <Pressable onPress={() => router.back()} style={styles.primaryBtn}>
            <Text style={styles.primaryBtnText}>Voltar</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => (step > 1 ? setStep((s) => (s - 1) as 1 | 2 | 3) : router.back())}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
          hitSlop={8}
          style={styles.backRow}
        >
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Reportar Preço</Text>
        </Pressable>
        <Text style={styles.stepIndicator}>Passo {step}/3</Text>
      </View>

      <View style={styles.stepBar}>
        {[1, 2, 3].map((n) => (
          <View
            key={n}
            style={[
              styles.stepSegment,
              n <= step && { backgroundColor: tokens.colors.brand.primary },
            ]}
          />
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        {step === 1 && (
          <>
            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>1. Onde você está?</Text>
                {!userCoords && (
                  <Pressable
                    onPress={() => void requestUserLocation()}
                    style={styles.gpsChip}
                  >
                    <MapPin color={tokens.colors.brand.primary} size={13} />
                    <Text style={styles.gpsChipText}>GPS</Text>
                  </Pressable>
                )}
              </View>
              <View style={styles.searchBar}>
                <Search color={tokens.colors.brand.primary} size={16} />
                <TextInput
                  value={storeQuery}
                  onChangeText={setStoreQuery}
                  placeholder="Buscar mercado por nome ou cidade..."
                  placeholderTextColor={tokens.colors.text.muted}
                  style={styles.searchInput}
                />
              </View>
            </Card>

            {storesLoading ? (
              <ActivityIndicator size="small" color={tokens.colors.brand.primary} />
            ) : stores.length === 0 ? (
              <Card>
                <Text style={styles.helperText}>
                  Nenhum mercado encontrado ainda. Escaneie uma NFC-e primeiro para cadastrar o estabelecimento automaticamente.
                </Text>
              </Card>
            ) : (
              <View style={styles.list}>
                {stores.map((st) => {
                  const dist = formatDistanceKm(st.distanceKm);
                  const selected = selectedStore?.id === st.id;
                  return (
                    <Pressable
                      key={st.id}
                      onPress={() => {
                        setSelectedStore(st);
                        setStep(2);
                      }}
                      style={[
                        styles.optionCard,
                        selected && styles.optionCardSelected,
                      ]}
                    >
                      <Store
                        color={
                          selected
                            ? tokens.colors.brand.primary
                            : tokens.colors.text.secondary
                        }
                        size={18}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.optionTitle}>{st.displayName}</Text>
                        <Text style={styles.optionMeta}>
                          {[st.neighborhood, st.city, st.uf]
                            .filter(Boolean)
                            .join(" · ") || st.cnpj}
                          {dist ? ` · ${dist}` : ""}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <Card style={styles.card}>
              <Text style={styles.cardTitle}>2. Qual é o produto?</Text>
              <Text style={styles.helperText}>
                Mercado: {selectedStore?.displayName}
              </Text>
              <Pressable
                onPress={() => void handleOpenCamera()}
                accessibilityRole="button"
                accessibilityLabel="Tirar foto da etiqueta para leitura automática"
                style={styles.ocrBtn}
              >
                <Camera color={tokens.colors.brand.primary} size={17} />
                <Text style={styles.ocrBtnText}>
                  {ocrLoading
                    ? "Lendo etiqueta..."
                    : "Foto da etiqueta (OCR opcional)"}
                </Text>
              </Pressable>
              <View style={styles.searchBar}>
                <Search color={tokens.colors.brand.primary} size={16} />
                <TextInput
                  value={productQuery}
                  onChangeText={setProductQuery}
                  placeholder="Buscar produto no catálogo..."
                  placeholderTextColor={tokens.colors.text.muted}
                  style={styles.searchInput}
                />
              </View>
            </Card>

            {ocrCandidates.length > 0 && (
              <Card style={styles.card}>
                <Text style={styles.subLabel}>Sugestões da etiqueta</Text>
                {ocrCandidates.map((cand, idx) => (
                  <Pressable
                    key={`${cand.canonicalKey}-${cand.variantKey ?? idx}`}
                    onPress={() => {
                      setSelectedCanonicalKey(cand.canonicalKey);
                      setSelectedVariantKey(cand.variantKey);
                      setSelectedProductLabel(
                        cand.variantDisplayName || cand.canonicalDisplayName
                      );
                      setStep(3);
                    }}
                    style={styles.optionCard}
                  >
                    <Text style={styles.optionTitle}>
                      {cand.variantDisplayName || cand.canonicalDisplayName}
                    </Text>
                  </Pressable>
                ))}
              </Card>
            )}

            {catalogLoading ? (
              <ActivityIndicator size="small" color={tokens.colors.brand.primary} />
            ) : (
              <View style={styles.list}>
                {catalog.map((item) => (
                  <Card key={item.canonicalKey} style={styles.catalogCard}>
                    <Pressable
                      onPress={() => {
                        setSelectedCanonicalKey(item.canonicalKey);
                        setSelectedVariantKey(null);
                        setSelectedProductLabel(item.displayName);
                        setUnit(item.defaultUnit);
                        setStep(3);
                      }}
                      style={styles.rowBetween}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.optionTitle}>{item.displayName}</Text>
                        <Text style={styles.optionMeta}>
                          {item.category} · Produto Base
                        </Text>
                      </View>
                      <Check color={tokens.colors.brand.primary} size={16} />
                    </Pressable>
                    {item.variants.length > 0 && (
                      <View style={styles.variantChips}>
                        {item.variants.map((v) => (
                          <Pressable
                            key={v.variantKey}
                            onPress={() => {
                              setSelectedCanonicalKey(item.canonicalKey);
                              setSelectedVariantKey(v.variantKey);
                              setSelectedProductLabel(v.displayName);
                              setUnit(v.packUnit ?? item.defaultUnit);
                              setStep(3);
                            }}
                            style={styles.variantChip}
                          >
                            <Text style={styles.variantChipText}>
                              {v.displayName}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </Card>
                ))}
              </View>
            )}
          </>
        )}

        {step === 3 && (
          <Card style={styles.card}>
            <Text style={styles.cardTitle}>3. Preço unitário</Text>
            <Text style={styles.helperText}>
              {selectedStore?.displayName} · {selectedProductLabel}
              {hasLabelPhoto ? " · Foto da etiqueta validada (+72h)" : ""}
            </Text>

            <Text style={styles.subLabel}>Valor em R$</Text>
            <TextInput
              value={priceInput}
              onChangeText={setPriceInput}
              keyboardType="decimal-pad"
              placeholder="0,00"
              placeholderTextColor={tokens.colors.text.muted}
              style={styles.priceInput}
            />

            <Text style={styles.subLabel}>Unidade</Text>
            <View style={styles.unitRow}>
              {UNITS.map((u) => {
                const active = unit === u;
                return (
                  <Pressable
                    key={u}
                    onPress={() => setUnit(u)}
                    style={[styles.unitPill, active && styles.unitPillActive]}
                  >
                    <Text
                      style={[
                        styles.unitPillText,
                        active && styles.unitPillTextActive,
                      ]}
                    >
                      {u}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.switchRow}>
              <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Tag color={tokens.colors.semantic.warning} size={16} />
                <Text style={styles.switchLabel}>É promoção / oferta?</Text>
              </View>
              <Switch
                value={isPromo}
                onValueChange={setIsPromo}
                accessibilityLabel="Marcar preço como promoção ou oferta"
                trackColor={{
                  false: tokens.colors.border.input,
                  true: tokens.colors.brand.primary,
                }}
                thumbColor="#FFFFFF"
              />
            </View>

            <Pressable
              disabled={submitting}
              onPress={() => void submitReport(false)}
              style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
            >
              <Text style={styles.primaryBtnText}>
                {submitting ? "Publicando..." : "Publicar Preço"}
              </Text>
            </Pressable>
          </Card>
        )}
      </ScrollView>

      <Modal
        visible={cameraOpen}
        animationType="slide"
        onRequestClose={() => setCameraOpen(false)}
      >
        <View style={styles.cameraContainer}>
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing="back"
          />
          <SafeAreaView style={styles.cameraOverlay} edges={["top", "bottom"]}>
            <Pressable
              onPress={() => setCameraOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Fechar câmera"
              hitSlop={8}
              style={styles.closeCamBtn}
            >
              <X color="#FFFFFF" size={22} />
            </Pressable>
            <View style={styles.captureBar}>
              <Pressable
                onPress={() => void handleCaptureLabel()}
                accessibilityRole="button"
                accessibilityLabel="Capturar foto da etiqueta"
                style={styles.captureBtn}
              >
                <Camera color="#FFFFFF" size={24} />
              </Pressable>
              <Text style={styles.captureHint}>
                Enquadre a etiqueta de preço da gôndola
              </Text>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  centerBox: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    gap: 12,
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 18, fontWeight: "800", color: tokens.colors.text.primary },
  stepIndicator: {
    fontSize: 12,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  stepBar: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  stepSegment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: tokens.colors.border.subtle,
  },
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { gap: 10 },
  catalogCard: { gap: 8 },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  subLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    color: tokens.colors.text.secondary,
  },
  helperText: {
    fontSize: 12,
    color: tokens.colors.text.secondary,
    lineHeight: 17,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  gpsChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  gpsChipText: {
    fontSize: 11,
    fontWeight: "700",
    color: tokens.colors.brand.primary,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: { flex: 1, fontSize: 13.5, color: tokens.colors.text.primary },
  ocrBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: 12,
    height: 44,
  },
  ocrBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: tokens.colors.brand.dark,
  },
  list: { gap: 8 },
  optionCard: {
    backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  optionCardSelected: {
    borderColor: tokens.colors.brand.primary,
    backgroundColor: tokens.colors.brand.soft,
  },
  optionTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  optionMeta: {
    fontSize: 11,
    color: tokens.colors.text.secondary,
  },
  variantChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  variantChip: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: tokens.radius.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  variantChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
  priceInput: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.brand.primary,
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 54,
    fontSize: 22,
    fontWeight: "800",
    color: tokens.colors.text.primary,
  },
  unitRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  unitPill: {
    borderWidth: 1,
    borderColor: tokens.colors.border.subtle,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: tokens.colors.bg.canvas,
  },
  unitPillActive: {
    backgroundColor: tokens.colors.brand.primary,
    borderColor: tokens.colors.brand.primary,
  },
  unitPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: tokens.colors.text.secondary,
  },
  unitPillTextActive: { color: "#FFFFFF" },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  switchLabel: {
    fontSize: 13.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  primaryBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 14,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14.5, fontWeight: "700" },
  cameraContainer: { flex: 1, backgroundColor: tokens.colors.bg.darkCamera },
  cameraOverlay: {
    flex: 1,
    justifyContent: "space-between",
    padding: 16,
  },
  closeCamBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  captureBar: { alignItems: "center", gap: 10, paddingBottom: 12 },
  captureBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: tokens.colors.brand.primary,
    borderWidth: 4,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  captureHint: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
