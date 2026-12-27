import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import {
  ChevronLeft,
  Heart,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react-native";
import { CommunityStoreSummary, RadiusKm } from "@notacerta/shared";
import { useAuth } from "../application/AuthContext";
import { useAppData } from "../application/DataContext";
import { Card } from "../presentation/components/Card";
import { tokens } from "../presentation/theme/tokens";
import { formatDateTime } from "../presentation/utils/format";

const RADIUS_OPTIONS: RadiusKm[] = [3, 5, 10];

export default function SettingsScreen() {
  const router = useRouter();
  const { identity, isDemoMode, signOut } = useAuth();
  const {
    preferences,
    contributionImpact,
    favoriteStores,
    isPullSyncing,
    lastSyncedAt,
    updatePreferences,
    refreshCommunityProfile,
    pullCloudReceipts,
    toggleFavoriteStore,
    searchCommunityStores,
  } = useAppData();

  const [cityDraft, setCityDraft] = useState<string | null>(null);
  const [ufDraft, setUfDraft] = useState<string | null>(null);
  const [neighborhoodDraft, setNeighborhoodDraft] = useState<string | null>(null);
  const city = cityDraft ?? preferences.preferredCity ?? "";
  const uf = ufDraft ?? preferences.preferredUf ?? "";
  const neighborhood =
    neighborhoodDraft ?? preferences.preferredNeighborhood ?? "";
  const [savingLocation, setSavingLocation] = useState(false);

  const [storeQuery, setStoreQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CommunityStoreSummary[]>([]);
  const [searchingStores, setSearchingStores] = useState(false);

  useEffect(() => {
    if (identity) {
      void refreshCommunityProfile();
    }
  }, [identity, refreshCommunityProfile]);

  const handleToggleShare = async (value: boolean) => {
    await updatePreferences({ sharePricesAnonymously: value });
  };

  const handleSelectRadius = async (radius: RadiusKm) => {
    await updatePreferences({ preferredRadiusKm: radius });
  };

  const handleSaveLocation = async () => {
    setSavingLocation(true);
    try {
      await updatePreferences({
        preferredCity: city.trim() || null,
        preferredUf: uf.trim().toUpperCase().slice(0, 2) || null,
        preferredNeighborhood: neighborhood.trim() || null,
      });
      setCityDraft(null);
      setUfDraft(null);
      setNeighborhoodDraft(null);
      Alert.alert("Localização salva", "Suas preferências de região foram atualizadas.");
    } finally {
      setSavingLocation(false);
    }
  };

  const handleSearchStores = async () => {
    if (!identity) return;
    setSearchingStores(true);
    try {
      const results = await searchCommunityStores(storeQuery);
      setSearchResults(results);
    } catch (err) {
      Alert.alert(
        "Erro na busca",
        err instanceof Error ? err.message : "Não foi possível buscar estabelecimentos."
      );
    } finally {
      setSearchingStores(false);
    }
  };

  const handleRestoreSync = async () => {
    try {
      const result = await pullCloudReceipts(true);
      Alert.alert(
        "Sincronização concluída",
        `${result.applied} nota(s) atualizada(s) e ${result.deleted} removida(s) da nuvem.`
      );
    } catch (err) {
      Alert.alert(
        "Erro ao sincronizar",
        err instanceof Error ? err.message : "Tente novamente mais tarde."
      );
    }
  };

  const favoriteIds = new Set(favoriteStores.map((s) => s.id));
  const totalContributed =
    contributionImpact.nfceObservationsCount +
    contributionImpact.manualReportsCount;

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
          hitSlop={8}
          style={styles.backRow}
        >
          <ChevronLeft color={tokens.colors.text.primary} size={22} />
          <Text style={styles.title}>Perfil & Configurações</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <Card style={styles.sectionCard}>
          <View style={styles.sectionTitleRow}>
            <Sparkles color={tokens.colors.brand.primary} size={17} />
            <Text style={styles.sectionTitle}>Seu Impacto na Comunidade</Text>
          </View>
          <Text style={styles.impactHeadline}>
            {totalContributed === 0
              ? "Confirme sua próxima nota para ajudar sua região a economizar."
              : `Você já contribuiu com ${totalContributed} preço${totalContributed === 1 ? "" : "s"} anônimo${totalContributed === 1 ? "" : "s"}.`}
          </Text>
          <View style={styles.impactMetrics}>
            <View style={styles.impactBox}>
              <Text style={styles.impactValue}>
                {contributionImpact.nfceObservationsCount}
              </Text>
              <Text style={styles.impactLabel}>via NFC-e</Text>
            </View>
            <View style={styles.impactBox}>
              <Text style={styles.impactValue}>
                {contributionImpact.manualReportsCount}
              </Text>
              <Text style={styles.impactLabel}>reportes</Text>
            </View>
            <View style={styles.impactBox}>
              <Text style={styles.impactValue}>
                {contributionImpact.totalConfirmationsReceived}
              </Text>
              <Text style={styles.impactLabel}>confirmações</Text>
            </View>
          </View>
        </Card>

        <Card style={styles.sectionCard}>
          <View style={styles.sectionTitleRow}>
            <ShieldCheck color={tokens.colors.brand.primary} size={17} />
            <Text style={styles.sectionTitle}>Privacidade (LGPD)</Text>
          </View>
          <View style={styles.switchRow}>
            <View style={styles.switchTextCol}>
              <Text style={styles.switchLabel}>
                Compartilhar preços anonimamente
              </Text>
              <Text style={styles.helperText}>
                Ao confirmar uma nota, apenas o preço unitário e o mercado são
                enviados, com horário arredondado para a hora cheia. Nenhuma
                informação pessoal ou chave da nota é exposta.
              </Text>
            </View>
            <Switch
              value={preferences.sharePricesAnonymously}
              onValueChange={(v) => void handleToggleShare(v)}
              accessibilityLabel="Compartilhar preços anonimamente"
              trackColor={{
                false: tokens.colors.border.input,
                true: tokens.colors.brand.primary,
              }}
              thumbColor="#FFFFFF"
            />
          </View>
        </Card>

        <Card style={styles.sectionCard}>
          <View style={styles.sectionTitleRow}>
            <MapPin color={tokens.colors.brand.primary} size={17} />
            <Text style={styles.sectionTitle}>Região e Raio de Busca</Text>
          </View>
          <Text style={styles.fieldLabel}>Raio padrão (GPS)</Text>
          <View style={styles.radiusRow}>
            {RADIUS_OPTIONS.map((radius) => {
              const active = preferences.preferredRadiusKm === radius;
              return (
                <Pressable
                  key={radius}
                  onPress={() => void handleSelectRadius(radius)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`Raio de ${radius} quilômetros`}
                  style={[styles.radiusPill, active && styles.radiusPillActive]}
                >
                  <Text
                    style={[
                      styles.radiusText,
                      active && styles.radiusTextActive,
                    ]}
                  >
                    {radius} km
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>Fallback manual (sem GPS)</Text>
          <View style={styles.cityRow}>
            <TextInput
              value={city}
              onChangeText={setCityDraft}
              placeholder="Cidade"
              placeholderTextColor={tokens.colors.text.muted}
              style={[styles.input, { flex: 1 }]}
            />
            <TextInput
              value={uf}
              onChangeText={(txt) => setUfDraft(txt.toUpperCase().slice(0, 2))}
              placeholder="UF"
              placeholderTextColor={tokens.colors.text.muted}
              maxLength={2}
              autoCapitalize="characters"
              style={[styles.input, { width: 64, textAlign: "center" }]}
            />
          </View>
          <TextInput
            value={neighborhood}
            onChangeText={setNeighborhoodDraft}
            placeholder="Bairro (opcional)"
            placeholderTextColor={tokens.colors.text.muted}
            style={styles.input}
          />
          <Pressable
            disabled={savingLocation}
            onPress={() => void handleSaveLocation()}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>
              {savingLocation ? "Salvando..." : "Salvar região"}
            </Text>
          </Pressable>
        </Card>

        {identity && (
          <Card style={styles.sectionCard}>
            <View style={styles.sectionTitleRow}>
              <Heart color={tokens.colors.brand.primary} size={17} />
              <Text style={styles.sectionTitle}>Meus Mercados Favoritos</Text>
            </View>
            {favoriteStores.length === 0 ? (
              <Text style={styles.helperText}>
                Nenhum mercado favorito selecionado ainda.
              </Text>
            ) : (
              <View style={styles.storeList}>
                {favoriteStores.map((st) => (
                  <View key={st.id} style={styles.storeRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.storeName}>{st.displayName}</Text>
                      <Text style={styles.storeMeta}>
                        {[st.neighborhood, st.city, st.uf]
                          .filter(Boolean)
                          .join(" · ") || st.cnpj}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => void toggleFavoriteStore(st)}
                      style={styles.favBtnActive}
                    >
                      <Heart color="#FFFFFF" size={14} fill="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.searchRow}>
              <TextInput
                value={storeQuery}
                onChangeText={setStoreQuery}
                placeholder="Buscar mercado cadastrado..."
                placeholderTextColor={tokens.colors.text.muted}
                style={[styles.input, { flex: 1 }]}
                onSubmitEditing={() => void handleSearchStores()}
              />
              <Pressable
                onPress={() => void handleSearchStores()}
                style={styles.searchBtn}
              >
                {searchingStores ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Search color="#FFFFFF" size={16} />
                )}
              </Pressable>
            </View>

            {searchResults.length > 0 && (
              <View style={styles.storeList}>
                {searchResults.map((st) => {
                  const isFav = favoriteIds.has(st.id);
                  return (
                    <View key={st.id} style={styles.storeRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.storeName}>{st.displayName}</Text>
                        <Text style={styles.storeMeta}>
                          {[st.neighborhood, st.city, st.uf]
                            .filter(Boolean)
                            .join(" · ") || st.cnpj}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => void toggleFavoriteStore(st)}
                        style={isFav ? styles.favBtnActive : styles.favBtn}
                      >
                        <Heart
                          color={
                            isFav ? "#FFFFFF" : tokens.colors.brand.primary
                          }
                          size={14}
                          fill={isFav ? "#FFFFFF" : "none"}
                        />
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </Card>
        )}

        {identity && (
          <Card style={styles.sectionCard}>
            <View style={styles.sectionTitleRow}>
              <RefreshCw color={tokens.colors.brand.primary} size={17} />
              <Text style={styles.sectionTitle}>Sincronização na Nuvem</Text>
            </View>
            <Text style={styles.helperText}>
              {lastSyncedAt
                ? `Última sincronização: ${formatDateTime(lastSyncedAt)}`
                : "Suas notas são restauradas automaticamente ao entrar em outro aparelho."}
            </Text>
            <Pressable
              disabled={isPullSyncing}
              onPress={() => void handleRestoreSync()}
              style={styles.secondaryBtn}
            >
              {isPullSyncing ? (
                <ActivityIndicator
                  size="small"
                  color={tokens.colors.brand.primary}
                />
              ) : (
                <RefreshCw color={tokens.colors.brand.primary} size={16} />
              )}
              <Text style={styles.secondaryBtnText}>
                {isPullSyncing
                  ? "Sincronizando..."
                  : "Restaurar / Sincronizar notas"}
              </Text>
            </Pressable>
          </Card>
        )}

        <Pressable onPress={() => void signOut()} style={styles.logoutBtn}>
          <LogOut color={tokens.colors.semantic.danger} size={17} />
          <Text style={styles.logoutBtnText}>
            {isDemoMode ? "Sair do Modo Demo" : "Sair da conta"}
          </Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 18, fontWeight: "800", color: tokens.colors.text.primary },
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  sectionCard: { gap: 10 },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: {
    fontSize: 14.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  impactHeadline: {
    fontSize: 12.5,
    fontWeight: "500",
    color: tokens.colors.text.secondary,
    lineHeight: 18,
  },
  impactMetrics: { flexDirection: "row", gap: 8 },
  impactBox: {
    flex: 1,
    backgroundColor: tokens.colors.brand.soft,
    borderRadius: 10,
    padding: 10,
    alignItems: "center",
    gap: 2,
  },
  impactValue: {
    fontSize: 18,
    fontWeight: "800",
    color: tokens.colors.brand.dark,
  },
  impactLabel: {
    fontSize: 10.5,
    fontWeight: "600",
    color: tokens.colors.text.secondary,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  switchTextCol: { flex: 1, gap: 4 },
  switchLabel: {
    fontSize: 13.5,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  helperText: {
    fontSize: 11.5,
    color: tokens.colors.text.secondary,
    lineHeight: 16,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    color: tokens.colors.text.secondary,
  },
  radiusRow: { flexDirection: "row", gap: 8 },
  radiusPill: {
    flex: 1,
    borderWidth: 1,
    borderColor: tokens.colors.border.subtle,
    backgroundColor: tokens.colors.bg.canvas,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  radiusPillActive: {
    backgroundColor: tokens.colors.brand.primary,
    borderColor: tokens.colors.brand.primary,
  },
  radiusText: {
    fontSize: 13,
    fontWeight: "700",
    color: tokens.colors.text.secondary,
  },
  radiusTextActive: { color: "#FFFFFF" },
  cityRow: { flexDirection: "row", gap: 8 },
  input: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 13.5,
    color: tokens.colors.text.primary,
  },
  primaryBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 12,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 13.5, fontWeight: "700" },
  secondaryBtn: {
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    borderRadius: 12,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  secondaryBtnText: {
    color: tokens.colors.brand.dark,
    fontSize: 13.5,
    fontWeight: "700",
  },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  searchBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: tokens.colors.brand.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  storeList: { gap: 8 },
  storeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: tokens.colors.bg.canvas,
    borderRadius: 10,
    padding: 10,
  },
  storeName: {
    fontSize: 13,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  storeMeta: {
    fontSize: 11,
    color: tokens.colors.text.secondary,
  },
  favBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  favBtnActive: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: tokens.colors.brand.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  logoutBtn: {
    backgroundColor: tokens.colors.semantic.dangerSoft,
    borderRadius: 12,
    height: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  logoutBtnText: {
    color: tokens.colors.semantic.danger,
    fontSize: 13.5,
    fontWeight: "700",
  },
});
