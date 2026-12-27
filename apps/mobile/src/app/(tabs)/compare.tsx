import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Flag,
  Heart,
  MapPin,
  Search,
  ShieldCheck,
  Tag,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from "lucide-react-native";
import {
  CATEGORIES,
  CategoryName,
  CommunityCatalogItemDTO,
  CommunityPriceComparisonDTO,
  compareProductPrices,
  formatDistanceKm,
  formatGeoScopeNotice,
  formatRelativeAgePtBr,
  NearbyPromotionDTO,
  VoteType,
} from "@notacerta/shared";
import { useAuth } from "../../application/AuthContext";
import { useAppData } from "../../application/DataContext";
import { Card } from "../../presentation/components/Card";
import { tokens } from "../../presentation/theme/tokens";
import { formatCurrency, formatShortDate } from "../../presentation/utils/format";

export default function CompareScreen() {
  const { identity } = useAuth();
  const {
    items,
    receipts,
    stores,
    canonicalProducts,
    geoFilter,
    userCoords,
    requestUserLocation,
    nearbyPromotions,
    refreshNearbyPromotions,
    compareCommunityProduct,
    getCommunityCatalog,
    votePriceObservation,
    suggestCatalogMerge,
  } = useAppData();

  const [mergeModalVisible, setMergeModalVisible] = useState(false);
  const [mergeReason, setMergeReason] = useState("");
  const [submittingMerge, setSubmittingMerge] = useState(false);

  const [mainTab, setMainTab] = useState<"radar" | "compare">(
    identity ? "radar" : "compare"
  );
  const [dataSource, setDataSource] = useState<"community" | "personal">(
    identity ? "community" : "personal"
  );
  const effectiveDataSource = identity ? dataSource : "personal";

  // Radar state
  const [radarCategory, setRadarCategory] = useState<CategoryName | "Todas">("Todas");
  const [filteredRadarItems, setFilteredRadarItems] = useState<NearbyPromotionDTO[]>([]);
  const [radarLoading, setRadarLoading] = useState(false);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarReloadToken, setRadarReloadToken] = useState(0);

  // Personal compare state
  const [selectedKey, setSelectedKey] = useState("cebola");
  const [search, setSearch] = useState("");

  // Community compare state
  const [communityLevel, setCommunityLevel] = useState<"canonical" | "variant">(
    "canonical"
  );
  const [catalog, setCatalog] = useState<CommunityCatalogItemDTO[]>([]);
  const [selectedCommunityKey, setSelectedCommunityKey] = useState<string>("");
  const [selectedVariantKey, setSelectedVariantKey] = useState<string | null>(null);
  const [communityComparison, setCommunityComparison] =
    useState<CommunityPriceComparisonDTO | null>(null);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState<string | null>(null);
  const [communityReloadToken, setCommunityReloadToken] = useState(0);

  const radarItems =
    radarCategory === "Todas" ? nearbyPromotions : filteredRadarItems;

  useEffect(() => {
    if (radarCategory === "Todas" || !identity) {
      return;
    }
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setRadarLoading(true);
        setRadarError(null);
        return refreshNearbyPromotions(radarCategory);
      })
      .then((rows) => {
        if (!cancelled && rows) setFilteredRadarItems(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRadarError(
            err instanceof Error
              ? err.message
              : "Não foi possível carregar as promoções."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRadarLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [identity, radarCategory, radarReloadToken, refreshNearbyPromotions]);

  useEffect(() => {
    if (!identity || effectiveDataSource !== "community") return;
    const timer = setTimeout(() => {
      void getCommunityCatalog(search, 25)
        .then((rows) => {
          setCatalog(rows);
          setSelectedCommunityKey((prev) => {
            if (prev && rows.some((r) => r.canonicalKey === prev)) return prev;
            return rows[0]?.canonicalKey ?? "";
          });
        })
        .catch(() => {
          // handled on compare request
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [effectiveDataSource, getCommunityCatalog, identity, search]);

  const activeCatalogItem = useMemo(
    () => catalog.find((c) => c.canonicalKey === selectedCommunityKey) ?? null,
    [catalog, selectedCommunityKey]
  );

  const hasVariants = Boolean(
    activeCatalogItem && activeCatalogItem.variants.length > 0
  );
  const effectiveVariantKey = useMemo(() => {
    if (!activeCatalogItem || activeCatalogItem.variants.length === 0) return null;
    if (
      selectedVariantKey &&
      activeCatalogItem.variants.some((v) => v.variantKey === selectedVariantKey)
    ) {
      return selectedVariantKey;
    }
    return activeCatalogItem.variants[0]?.variantKey ?? null;
  }, [activeCatalogItem, selectedVariantKey]);
  const effectiveLevel: "canonical" | "variant" =
    hasVariants && communityLevel === "variant" && effectiveVariantKey
      ? "variant"
      : "canonical";

  useEffect(() => {
    if (!identity || effectiveDataSource !== "community" || !selectedCommunityKey) {
      return;
    }
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setCommunityLoading(true);
        setCommunityError(null);
        return compareCommunityProduct(selectedCommunityKey, {
          level: effectiveLevel,
          variantKey: effectiveLevel === "variant" ? effectiveVariantKey : null,
        });
      })
      .then((res) => {
        if (!cancelled) setCommunityComparison(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCommunityComparison(null);
          setCommunityError(
            err instanceof Error
              ? err.message
              : "Não foi possível comparar preços agora."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCommunityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    communityReloadToken,
    compareCommunityProduct,
    effectiveDataSource,
    effectiveLevel,
    effectiveVariantKey,
    identity,
    selectedCommunityKey,
  ]);

  // Personal comparison
  const matchingProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return canonicalProducts;
    return canonicalProducts.filter((cp) => cp.displayName.toLowerCase().includes(q));
  }, [canonicalProducts, search]);

  const activePersonalKey =
    matchingProducts.find((c) => c.canonicalKey === selectedKey)?.canonicalKey ??
    matchingProducts[0]?.canonicalKey ??
    "cebola";

  const personalComparison = useMemo(
    () => compareProductPrices(activePersonalKey, items, receipts, stores, canonicalProducts),
    [activePersonalKey, items, receipts, stores, canonicalProducts]
  );

  const radarScopeNotice = useMemo(() => {
    const first = radarItems[0];
    if (!first) return null;
    return formatGeoScopeNotice(
      first.scopeApplied,
      geoFilter.radiusKm,
      geoFilter.city ?? first.city,
      geoFilter.uf ?? first.uf
    );
  }, [geoFilter.city, geoFilter.radiusKm, geoFilter.uf, radarItems]);

  const communityScopeNotice = useMemo(() => {
    if (!communityComparison) return null;
    return formatGeoScopeNotice(
      communityComparison.scopeApplied,
      geoFilter.radiusKm,
      geoFilter.city,
      geoFilter.uf
    );
  }, [communityComparison, geoFilter.city, geoFilter.radiusKm, geoFilter.uf]);

  const handleOpenPromoInCompare = (promo: NearbyPromotionDTO) => {
    setDataSource("community");
    setSelectedCommunityKey(promo.canonicalKey);
    if (promo.variantKey) {
      setSelectedVariantKey(promo.variantKey);
      setCommunityLevel("variant");
    } else {
      setCommunityLevel("canonical");
    }
    setMainTab("compare");
  };

  const handleVote = async (observationId: number, voteType: VoteType) => {
    try {
      const updated = await votePriceObservation(observationId, voteType);
      setFilteredRadarItems((prev) =>
        updated.status === "active"
          ? prev.map((p) =>
              p.observationId === observationId
                ? {
                    ...p,
                    confirmCount: updated.confirmCount,
                    rejectCount: updated.rejectCount,
                    expiresAt: updated.expiresAt,
                  }
                : p
            )
          : prev.filter((p) => p.observationId !== observationId)
      );
      if (radarCategory === "Todas") {
        void refreshNearbyPromotions(null);
      }
      setCommunityComparison((prev) => {
        if (!prev) return prev;
        const offers =
          updated.status === "active"
            ? prev.offers.map((o) =>
                o.observationId === observationId
                  ? {
                      ...o,
                      confirmCount: updated.confirmCount,
                      rejectCount: updated.rejectCount,
                      expiresAt: updated.expiresAt,
                    }
                  : o
              )
            : prev.offers.filter((o) => o.observationId !== observationId);
        return { ...prev, offers };
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Erro ao votar.";
      const friendly = raw.includes("SELF_VOTE_NOT_ALLOWED")
        ? "Você não pode votar no seu próprio reporte."
        : raw.includes("RATE_LIMIT_EXCEEDED")
          ? "Limite de votos atingido por agora. Tente mais tarde."
          : raw;
      Alert.alert("Voto não registrado", friendly);
    }
  };

  const handleSubmitMergeSuggestion = async () => {
    if (!communityComparison || submittingMerge) return;
    setSubmittingMerge(true);
    try {
      await suggestCatalogMerge({
        entityType: communityComparison.level,
        sourceKey:
          communityComparison.level === "variant" && communityComparison.variantKey
            ? communityComparison.variantKey
            : communityComparison.canonicalKey,
        reason: mergeReason.trim() || "Possível duplicidade ou erro de normalização",
      });
      setMergeReason("");
      setMergeModalVisible(false);
      Alert.alert(
        "Sugestão enviada",
        "Obrigado! Nossa fila de revisão vai analisar o agrupamento desse produto."
      );
    } catch (err) {
      Alert.alert(
        "Erro ao enviar",
        err instanceof Error ? err.message : "Tente novamente."
      );
    } finally {
      setSubmittingMerge(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Explorar & Comparar</Text>
          {identity && !userCoords && (
            <Pressable
              onPress={() => void requestUserLocation()}
              style={styles.gpsChip}
            >
              <MapPin color={tokens.colors.brand.primary} size={13} />
              <Text style={styles.gpsChipText}>GPS</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.segmented}>
          <Pressable
            onPress={() => setMainTab("radar")}
            style={[styles.segmentBtn, mainTab === "radar" && styles.segmentBtnActive]}
          >
            <Tag
              color={mainTab === "radar" ? "#FFFFFF" : tokens.colors.text.secondary}
              size={14}
            />
            <Text
              style={[
                styles.segmentText,
                mainTab === "radar" && styles.segmentTextActive,
              ]}
            >
              Radar de Promoções
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setMainTab("compare")}
            style={[styles.segmentBtn, mainTab === "compare" && styles.segmentBtnActive]}
          >
            <Search
              color={mainTab === "compare" ? "#FFFFFF" : tokens.colors.text.secondary}
              size={14}
            />
            <Text
              style={[
                styles.segmentText,
                mainTab === "compare" && styles.segmentTextActive,
              ]}
            >
              Comparar Produto
            </Text>
          </Pressable>
        </View>

        {mainTab === "radar" ? (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              {(["Todas", ...CATEGORIES] as const).map((cat) => {
                const active = radarCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setRadarCategory(cat)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {!identity ? (
              <Card>
                <Text style={styles.emptyText}>
                  Faça login para consultar promoções verificadas pela comunidade.
                </Text>
              </Card>
            ) : radarLoading ? (
              <ActivityIndicator
                size="small"
                color={tokens.colors.brand.primary}
                style={{ marginTop: 16 }}
              />
            ) : radarError ? (
              <Card>
                <Text style={styles.emptyText}>{radarError}</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setRadarReloadToken((t) => t + 1)}
                  style={styles.retryInlineBtn}
                >
                  <Text style={styles.retryInlineText}>Tentar novamente</Text>
                </Pressable>
              </Card>
            ) : radarItems.length === 0 ? (
              <Card>
                <Text style={styles.emptyText}>
                  Nenhuma promoção ativa encontrada neste filtro. Assim que novas NFC-e forem confirmadas na região, elas aparecerão aqui.
                </Text>
              </Card>
            ) : (
              <View style={styles.rankList}>
                {radarScopeNotice && (
                  <View style={styles.scopeBanner}>
                    <Text style={styles.scopeBannerText}>{radarScopeNotice}</Text>
                  </View>
                )}
                {radarItems.map((promo) => {
                  const dist = formatDistanceKm(promo.distanceKm);
                  const age = formatRelativeAgePtBr(promo.observedAt);
                  const isVerified = promo.source === "verified_nfce";
                  return (
                    <View
                      key={promo.observationId}
                      style={styles.rankCardCol}
                    >
                      <Pressable
                        onPress={() => handleOpenPromoInCompare(promo)}
                        style={styles.rankCardInner}
                      >
                        <View style={styles.rankLeft}>
                          <View style={styles.badgesInline}>
                            <View
                              style={[
                                styles.rankBadge,
                                {
                                  backgroundColor: isVerified
                                    ? tokens.colors.semantic.successSoft
                                    : tokens.colors.semantic.warningSoft,
                                },
                              ]}
                            >
                              {isVerified ? (
                                <ShieldCheck color={tokens.colors.semantic.success} size={11} />
                              ) : (
                                <Users color={tokens.colors.semantic.warning} size={11} />
                              )}
                              <Text
                                style={[
                                  styles.rankBadgeText,
                                  {
                                    color: isVerified
                                      ? tokens.colors.semantic.success
                                      : tokens.colors.semantic.warning,
                                  },
                                ]}
                              >
                                {isVerified ? "NFC-e verificada" : "Comunidade"}
                              </Text>
                            </View>
                            {promo.promoDiscountPct != null && (
                              <View style={styles.savingPill}>
                                <Text style={styles.savingPillText}>
                                  -{Math.round(promo.promoDiscountPct)}%
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.rankStore}>
                            {promo.variantDisplayName || promo.canonicalDisplayName}
                          </Text>
                          <Text style={styles.rankMeta}>
                            {promo.storeName}
                            {promo.isFavoriteStore ? " ★" : ""}
                            {dist ? ` · ${dist}` : ""}
                            {age ? ` · ${age}` : ""}
                          </Text>
                        </View>
                        <View style={styles.rankRight}>
                          <Text style={[styles.rankPrice, { color: tokens.colors.brand.primary }]}>
                            {formatCurrency(promo.unitPrice)}
                          </Text>
                          <Text style={styles.rankUnit}>por {promo.unit}</Text>
                        </View>
                      </Pressable>
                      <View style={styles.voteRow}>
                        <Pressable
                          onPress={() => void handleVote(promo.observationId, "still_valid")}
                          style={styles.voteBtn}
                        >
                          <ThumbsUp color={tokens.colors.semantic.success} size={12} />
                          <Text style={styles.voteText}>
                            Ainda vale ({promo.confirmCount})
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleVote(promo.observationId, "ended")}
                          style={styles.voteBtn}
                        >
                          <ThumbsDown color={tokens.colors.semantic.warning} size={12} />
                          <Text style={styles.voteText}>Acabou</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleVote(promo.observationId, "wrong_price")}
                          style={styles.voteBtn}
                        >
                          <Flag color={tokens.colors.semantic.danger} size={12} />
                          <Text style={styles.voteText}>Preço errado</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        ) : (
          <>
            {identity && (
              <View style={styles.sourceToggleRow}>
                <Pressable
                  onPress={() => setDataSource("community")}
                  style={[
                    styles.sourceBtn,
                    dataSource === "community" && styles.sourceBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.sourceBtnText,
                      dataSource === "community" && styles.sourceBtnTextActive,
                    ]}
                  >
                    Comunidade
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setDataSource("personal")}
                  style={[
                    styles.sourceBtn,
                    dataSource === "personal" && styles.sourceBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.sourceBtnText,
                      dataSource === "personal" && styles.sourceBtnTextActive,
                    ]}
                  >
                    Meus Preços
                  </Text>
                </Pressable>
              </View>
            )}

            <View style={styles.searchBar}>
              <Search color={tokens.colors.brand.primary} size={17} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Buscar produto para comparar..."
                placeholderTextColor={tokens.colors.text.muted}
                style={styles.searchInput}
              />
            </View>

            {effectiveDataSource === "community" && identity ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipsRow}
                >
                  {catalog.map((cp) => {
                    const active = cp.canonicalKey === selectedCommunityKey;
                    return (
                      <Pressable
                        key={cp.canonicalKey}
                        onPress={() => setSelectedCommunityKey(cp.canonicalKey)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {cp.displayName}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {activeCatalogItem && activeCatalogItem.variants.length > 0 && (
                  <View style={styles.levelBlock}>
                    <View style={styles.sourceToggleRow}>
                      <Pressable
                        onPress={() => setCommunityLevel("canonical")}
                        style={[
                          styles.levelPill,
                          communityLevel === "canonical" && styles.levelPillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.levelText,
                            communityLevel === "canonical" && styles.levelTextActive,
                          ]}
                        >
                          Produto Base
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setCommunityLevel("variant")}
                        style={[
                          styles.levelPill,
                          communityLevel === "variant" && styles.levelPillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.levelText,
                            communityLevel === "variant" && styles.levelTextActive,
                          ]}
                        >
                          Marca Exata
                        </Text>
                      </Pressable>
                    </View>

                    {communityLevel === "variant" && (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.chipsRow}
                      >
                        {activeCatalogItem.variants.map((v) => {
                          const active = v.variantKey === selectedVariantKey;
                          return (
                            <Pressable
                              key={v.variantKey}
                              onPress={() => setSelectedVariantKey(v.variantKey)}
                              style={[styles.chip, active && styles.chipActive]}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  active && styles.chipTextActive,
                                ]}
                              >
                                {v.displayName}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    )}
                  </View>
                )}

                {communityLoading ? (
                  <ActivityIndicator
                    size="small"
                    color={tokens.colors.brand.primary}
                    style={{ marginTop: 16 }}
                  />
                ) : communityError ? (
                  <Card>
                    <Text style={styles.emptyText}>{communityError}</Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setCommunityReloadToken((t) => t + 1)}
                      style={styles.retryInlineBtn}
                    >
                      <Text style={styles.retryInlineText}>Tentar novamente</Text>
                    </Pressable>
                  </Card>
                ) : !communityComparison ? (
                  <Card>
                    <Text style={styles.emptyText}>
                      Ainda não há preços comunitários ativos para este produto. Alterne para &quot;Meus Preços&quot; para ver seu histórico pessoal.
                    </Text>
                  </Card>
                ) : (
                  <>
                    {communityScopeNotice && (
                      <View style={styles.scopeBanner}>
                        <Text style={styles.scopeBannerText}>
                          {communityScopeNotice}
                        </Text>
                      </View>
                    )}
                    <Card style={styles.summaryCard}>
                      <View style={styles.summaryTop}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.prodTitle}>
                            {communityComparison.displayName} ({communityComparison.unit})
                          </Text>
                          <Text style={styles.prodMeta}>
                            {communityComparison.category} · {communityComparison.offers.length}{" "}
                            {communityComparison.offers.length === 1
                              ? "estabelecimento"
                              : "estabelecimentos"}
                          </Text>
                        </View>
                        {communityComparison.savingPercent > 0 && (
                          <View style={styles.savingPill}>
                            <Text style={styles.savingPillText}>
                              -{communityComparison.savingPercent.toFixed(1).replace(".", ",")}%
                            </Text>
                          </View>
                        )}
                      </View>

                      <View style={styles.statsRow}>
                        <View style={[styles.statBox, { backgroundColor: tokens.colors.brand.soft }]}>
                          <Text style={styles.statLabel}>Menor preço</Text>
                          <Text style={[styles.statValue, { color: tokens.colors.semantic.success }]}>
                            {formatCurrency(communityComparison.minPrice)}
                          </Text>
                        </View>
                        <View style={styles.statBox}>
                          <Text style={styles.statLabel}>Mediana</Text>
                          <Text style={styles.statValue}>
                            {formatCurrency(communityComparison.medianPrice)}
                          </Text>
                        </View>
                        <View style={styles.statBox}>
                          <Text style={styles.statLabel}>Maior preço</Text>
                          <Text style={[styles.statValue, { color: tokens.colors.semantic.danger }]}>
                            {formatCurrency(communityComparison.maxPrice)}
                          </Text>
                        </View>
                      </View>
                      <Pressable
                        onPress={() => setMergeModalVisible(true)}
                        style={styles.reportCatalogBtn}
                      >
                        <Flag color={tokens.colors.text.muted} size={12} />
                        <Text style={styles.reportCatalogText}>
                          Reportar erro de produto ou duplicidade
                        </Text>
                      </Pressable>
                    </Card>

                    <Text style={styles.sectionTitle}>Onde comprar mais barato</Text>
                    <View style={styles.rankList}>
                      {communityComparison.offers.map((offer, index) => {
                        const isBest = index === 0;
                        const dist = formatDistanceKm(offer.distanceKm);
                        const age = formatRelativeAgePtBr(offer.observedAt);
                        const isVerified = offer.source === "verified_nfce";
                        return (
                          <View
                            key={offer.observationId}
                            style={[styles.rankCardCol, isBest && styles.rankCardBest]}
                          >
                            <View style={styles.rankCardInner}>
                              <View style={styles.rankLeft}>
                                <View style={styles.badgesInline}>
                                  <View
                                    style={[
                                      styles.rankBadge,
                                      {
                                        backgroundColor: isBest
                                          ? tokens.colors.semantic.successSoft
                                          : tokens.colors.semantic.warningSoft,
                                      },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.rankBadgeText,
                                        {
                                          color: isBest
                                            ? tokens.colors.semantic.success
                                            : tokens.colors.semantic.warning,
                                        },
                                      ]}
                                    >
                                      {isBest
                                        ? "#1 Mais barato"
                                        : `#${index + 1} +${formatCurrency(offer.diffFromBest)}/${offer.unit.toLowerCase()}`}
                                    </Text>
                                  </View>
                                  <View
                                    style={[
                                      styles.rankBadge,
                                      {
                                        backgroundColor: isVerified
                                          ? tokens.colors.brand.soft
                                          : tokens.colors.semantic.warningSoft,
                                      },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.rankBadgeText,
                                        {
                                          color: isVerified
                                            ? tokens.colors.brand.primary
                                            : tokens.colors.semantic.warning,
                                        },
                                      ]}
                                    >
                                      {isVerified ? "NFC-e" : "Comunidade"}
                                    </Text>
                                  </View>
                                </View>
                                <View style={styles.storeRowInline}>
                                  <Text style={styles.rankStore}>{offer.storeName}</Text>
                                  {offer.isFavoriteStore && (
                                    <Heart
                                      color={tokens.colors.brand.primary}
                                      size={12}
                                      fill={tokens.colors.brand.primary}
                                    />
                                  )}
                                </View>
                                <Text style={styles.rankMeta}>
                                  {offer.variantDisplayName ? `${offer.variantDisplayName} · ` : ""}
                                  {dist ? `${dist} · ` : ""}
                                  {age}
                                </Text>
                              </View>
                              <View style={styles.rankRight}>
                                <Text
                                  style={[
                                    styles.rankPrice,
                                    isBest && { color: tokens.colors.brand.primary },
                                  ]}
                                >
                                  {formatCurrency(offer.unitPrice)}
                                </Text>
                                <Text style={styles.rankUnit}>por {offer.unit}</Text>
                              </View>
                            </View>
                            <View style={styles.voteRow}>
                              <Pressable
                                onPress={() => void handleVote(offer.observationId, "still_valid")}
                                style={styles.voteBtn}
                              >
                                <ThumbsUp color={tokens.colors.semantic.success} size={12} />
                                <Text style={styles.voteText}>
                                  Ainda vale ({offer.confirmCount})
                                </Text>
                              </Pressable>
                              <Pressable
                                onPress={() => void handleVote(offer.observationId, "ended")}
                                style={styles.voteBtn}
                              >
                                <ThumbsDown color={tokens.colors.semantic.warning} size={12} />
                                <Text style={styles.voteText}>Acabou</Text>
                              </Pressable>
                              <Pressable
                                onPress={() => void handleVote(offer.observationId, "wrong_price")}
                                style={styles.voteBtn}
                              >
                                <Flag color={tokens.colors.semantic.danger} size={12} />
                                <Text style={styles.voteText}>Errado</Text>
                              </Pressable>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </>
                )}
              </>
            ) : (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipsRow}
                >
                  {matchingProducts.map((cp) => {
                    const active = cp.canonicalKey === activePersonalKey;
                    return (
                      <Pressable
                        key={cp.canonicalKey}
                        onPress={() => setSelectedKey(cp.canonicalKey)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {cp.displayName}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {personalComparison && (
                  <>
                    <Card style={styles.summaryCard}>
                      <View style={styles.summaryTop}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.prodTitle}>
                            {personalComparison.displayName} ({personalComparison.unit})
                          </Text>
                          <Text style={styles.prodMeta}>
                            {personalComparison.category} · {personalComparison.offers.length}{" "}
                            {personalComparison.offers.length === 1
                              ? "estabelecimento"
                              : "estabelecimentos"}
                          </Text>
                        </View>
                        {personalComparison.savingPercent > 0 && (
                          <View style={styles.savingPill}>
                            <Text style={styles.savingPillText}>
                              Economia -{personalComparison.savingPercent.toFixed(1).replace(".", ",")}%
                            </Text>
                          </View>
                        )}
                      </View>

                      <View style={styles.statsRow}>
                        <View style={[styles.statBox, { backgroundColor: tokens.colors.brand.soft }]}>
                          <Text style={styles.statLabel}>Menor preço</Text>
                          <Text style={[styles.statValue, { color: tokens.colors.semantic.success }]}>
                            {formatCurrency(personalComparison.minPrice)}
                          </Text>
                        </View>
                        <View style={styles.statBox}>
                          <Text style={styles.statLabel}>Preço médio</Text>
                          <Text style={styles.statValue}>
                            {formatCurrency(personalComparison.avgPrice)}
                          </Text>
                        </View>
                        <View style={styles.statBox}>
                          <Text style={styles.statLabel}>Maior preço</Text>
                          <Text style={[styles.statValue, { color: tokens.colors.semantic.danger }]}>
                            {formatCurrency(personalComparison.maxPrice)}
                          </Text>
                        </View>
                      </View>
                    </Card>

                    <Text style={styles.sectionTitle}>Onde comprar mais barato</Text>
                    <View style={styles.rankList}>
                      {personalComparison.offers.map((offer, index) => {
                        const isBest = index === 0;
                        return (
                          <View
                            key={offer.storeId}
                            style={[styles.rankCard, isBest && styles.rankCardBest]}
                          >
                            <View style={styles.rankLeft}>
                              <View
                                style={[
                                  styles.rankBadge,
                                  {
                                    backgroundColor: isBest
                                      ? tokens.colors.semantic.successSoft
                                      : tokens.colors.semantic.warningSoft,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.rankBadgeText,
                                    {
                                      color: isBest
                                        ? tokens.colors.semantic.success
                                        : tokens.colors.semantic.warning,
                                    },
                                  ]}
                                >
                                  {isBest
                                    ? "#1 Mais barato"
                                    : `#${index + 1} +${formatCurrency(offer.diffFromBest)}/${offer.unit.toLowerCase()}`}
                                </Text>
                              </View>
                              <Text style={styles.rankStore}>{offer.storeShortName}</Text>
                              <Text style={styles.rankMeta}>
                                {offer.rawName} · {formatShortDate(offer.purchasedAt)}
                              </Text>
                            </View>
                            <View style={styles.rankRight}>
                              <Text
                                style={[
                                  styles.rankPrice,
                                  isBest && { color: tokens.colors.brand.primary },
                                ]}
                              >
                                {formatCurrency(offer.unitPrice)}
                              </Text>
                              <Text style={styles.rankUnit}>por {offer.unit}</Text>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>

      <Modal
        visible={mergeModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMergeModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Reportar erro de produto</Text>
              <Pressable onPress={() => setMergeModalVisible(false)}>
                <X color={tokens.colors.text.primary} size={20} />
              </Pressable>
            </View>
            <Text style={styles.rankMeta}>
              Produto: {communityComparison?.displayName}
            </Text>
            <TextInput
              value={mergeReason}
              onChangeText={setMergeReason}
              placeholder="Ex.: Este item é duplicado de outro ou está na categoria errada..."
              placeholderTextColor={tokens.colors.text.muted}
              multiline
              style={styles.modalInput}
            />
            <Pressable
              disabled={submittingMerge}
              onPress={() => void handleSubmitMergeSuggestion()}
              style={styles.modalSubmitBtn}
            >
              <Text style={styles.modalSubmitText}>
                {submittingMerge ? "Enviando..." : "Enviar sugestão"}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: tokens.colors.bg.canvas },
  container: { padding: 16, gap: 12, paddingBottom: 24 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 22, fontWeight: "800", color: tokens.colors.text.primary },
  gpsChip: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: tokens.colors.brand.soft, borderColor: tokens.colors.brand.border,
    borderWidth: 1, borderRadius: tokens.radius.full, paddingHorizontal: 10, paddingVertical: 5,
  },
  gpsChipText: { fontSize: 11.5, fontWeight: "700", color: tokens.colors.brand.primary },
  segmented: {
    flexDirection: "row", backgroundColor: tokens.colors.bg.segmentedTrack,
    borderRadius: 12, padding: 3, gap: 4,
  },
  segmentBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 5, borderRadius: 9, paddingVertical: 8,
  },
  segmentBtnActive: { backgroundColor: tokens.colors.brand.primary },
  segmentText: { fontSize: 12, fontWeight: "700", color: tokens.colors.text.secondary },
  segmentTextActive: { color: "#FFFFFF" },
  sourceToggleRow: { flexDirection: "row", gap: 8 },
  sourceBtn: {
    flex: 1, borderWidth: 1, borderColor: tokens.colors.border.subtle,
    backgroundColor: tokens.colors.bg.surface, borderRadius: 10, paddingVertical: 7, alignItems: "center",
  },
  sourceBtnActive: { backgroundColor: tokens.colors.brand.soft, borderColor: tokens.colors.brand.primary },
  sourceBtnText: { fontSize: 12, fontWeight: "700", color: tokens.colors.text.secondary },
  sourceBtnTextActive: { color: tokens.colors.brand.primary },
  levelBlock: { gap: 8 },
  levelPill: {
    flex: 1, borderRadius: tokens.radius.full, borderWidth: 1,
    borderColor: tokens.colors.border.subtle, paddingVertical: 5, alignItems: "center",
    backgroundColor: tokens.colors.bg.surface,
  },
  levelPillActive: { backgroundColor: tokens.colors.brand.dark, borderColor: tokens.colors.brand.dark },
  levelText: { fontSize: 11, fontWeight: "700", color: tokens.colors.text.secondary },
  levelTextActive: { color: "#FFFFFF" },
  searchBar: {
    flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: tokens.colors.bg.surface,
    borderColor: tokens.colors.brand.primary, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 12, height: 44,
  },
  searchInput: { flex: 1, fontSize: 13.5, fontWeight: "600", color: tokens.colors.text.primary },
  chipsRow: { gap: 6, paddingVertical: 2 },
  chip: {
    backgroundColor: tokens.colors.bg.surface, borderColor: tokens.colors.border.subtle,
    borderWidth: 1, borderRadius: tokens.radius.full, paddingHorizontal: 12, paddingVertical: 6,
  },
  chipActive: { backgroundColor: tokens.colors.brand.primary, borderColor: tokens.colors.brand.primary },
  chipText: { fontSize: 11.5, fontWeight: "600", color: tokens.colors.text.secondary },
  chipTextActive: { color: "#FFFFFF" },
  scopeBanner: {
    backgroundColor: tokens.colors.semantic.warningSoft, borderRadius: 10,
    paddingHorizontal: 10, paddingVertical: 7,
  },
  scopeBannerText: { fontSize: 11.5, fontWeight: "600", color: "#92400E" },
  emptyText: { fontSize: 12.5, color: tokens.colors.text.secondary, textAlign: "center", paddingVertical: 8, lineHeight: 18 },
  summaryCard: { gap: 12 },
  summaryTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  prodTitle: { fontSize: 16, fontWeight: "700", color: tokens.colors.text.primary },
  prodMeta: { fontSize: 11.5, color: tokens.colors.text.secondary, marginTop: 2 },
  savingPill: { backgroundColor: tokens.colors.semantic.successSoft, borderRadius: tokens.radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  savingPillText: { fontSize: 10.5, fontWeight: "700", color: tokens.colors.semantic.success },
  statsRow: { flexDirection: "row", gap: 8 },
  statBox: { flex: 1, backgroundColor: tokens.colors.bg.canvas, borderRadius: 10, padding: 10, gap: 2 },
  statLabel: { fontSize: 10.5, color: tokens.colors.text.secondary },
  statValue: { fontSize: 14, fontWeight: "800", color: tokens.colors.text.primary },
  sectionTitle: { fontSize: 14.5, fontWeight: "700", color: tokens.colors.text.primary },
  rankList: { gap: 8 },
  rankCard: {
    backgroundColor: tokens.colors.bg.surface, borderColor: tokens.colors.border.subtle, borderWidth: 1,
    borderRadius: 14, padding: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10,
  },
  rankCardBest: { borderColor: tokens.colors.brand.primary, borderWidth: 1.8 },
  rankLeft: { flex: 1, gap: 4 },
  badgesInline: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  rankBadge: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: tokens.radius.full, paddingHorizontal: 8, paddingVertical: 2 },
  rankBadgeText: { fontSize: 10, fontWeight: "700" },
  storeRowInline: { flexDirection: "row", alignItems: "center", gap: 5 },
  rankStore: { fontSize: 13.5, fontWeight: "700", color: tokens.colors.text.primary },
  rankMeta: { fontSize: 11, color: tokens.colors.text.secondary },
  rankRight: { alignItems: "flex-end" },
  rankPrice: { fontSize: 17, fontWeight: "800", color: tokens.colors.text.primary },
  rankUnit: { fontSize: 10.5, color: tokens.colors.text.muted },
  rankCardCol: {
    backgroundColor: tokens.colors.bg.surface, borderColor: tokens.colors.border.subtle,
    borderWidth: 1, borderRadius: 14, padding: 14, gap: 10,
  },
  rankCardInner: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10,
  },
  voteRow: {
    flexDirection: "row", gap: 6, borderTopWidth: 1, borderTopColor: tokens.colors.border.subtle,
    paddingTop: 8,
  },
  voteBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4,
    backgroundColor: tokens.colors.bg.canvas, borderRadius: 8, paddingVertical: 6,
  },
  voteText: { fontSize: 10.5, fontWeight: "600", color: tokens.colors.text.secondary },
  reportCatalogBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingTop: 4,
  },
  reportCatalogText: { fontSize: 11, fontWeight: "600", color: tokens.colors.text.muted },
  modalBackdrop: {
    flex: 1, backgroundColor: "rgba(17, 28, 23, 0.55)", justifyContent: "center", padding: 20,
  },
  modalCard: {
    backgroundColor: tokens.colors.bg.surface, borderRadius: 20, padding: 20, gap: 10,
  },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  modalTitle: { fontSize: 16, fontWeight: "700", color: tokens.colors.text.primary },
  modalInput: {
    backgroundColor: tokens.colors.bg.canvas, borderColor: tokens.colors.border.subtle,
    borderWidth: 1, borderRadius: 12, padding: 12, minHeight: 84,
    textAlignVertical: "top", fontSize: 13.5, color: tokens.colors.text.primary,
  },
  modalSubmitBtn: {
    backgroundColor: tokens.colors.brand.primary, borderRadius: 12, height: 44,
    alignItems: "center", justifyContent: "center",
  },
  modalSubmitText: { color: "#FFFFFF", fontSize: 13.5, fontWeight: "700" },
  retryInlineBtn: {
    marginTop: 8, alignSelf: "center", backgroundColor: tokens.colors.brand.soft,
    borderColor: tokens.colors.brand.border, borderWidth: 1,
    borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8,
  },
  retryInlineText: { fontSize: 12, fontWeight: "700", color: tokens.colors.brand.dark },
});
