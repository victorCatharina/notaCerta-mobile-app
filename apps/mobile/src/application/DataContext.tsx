import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, AppStateStatus } from "react-native";
import {
  AvailablePeriod,
  buildPendingExtractionId,
  CatalogMergeSuggestionInput,
  CategoryName,
  CommunityBestOfferDTO,
  CommunityCatalogItemDTO,
  CommunityPriceComparisonDTO,
  CommunityStoreSummary,
  ContributionImpactDTO,
  createRequestId,
  DEFAULT_USER_PRIVACY_PREFERENCES,
  ExtractNfceMeta,
  extractNfceFromQr,
  extractYearMonthFromIso,
  GeoFilterParams,
  IngestCommunityPricesRequest,
  maskAccessKey,
  NearbyPromotionDTO,
  NearbyStoreDTO,
  normalizeProductName,
  OcrLabelRequest,
  OcrLabelResponse,
  PaginatedReceiptItemsResult,
  PaginatedReceiptsResult,
  PendingExtraction,
  PeriodDashboardData,
  PeriodExportData,
  PeriodFilter,
  Receipt,
  ReceiptDraft,
  ReceiptItem,
  ReceiptPageQuery,
  ReceiptXrayDTO,
  reconcileSelectedPeriod,
  resolveDefaultPeriod,
  resolveNextPeriodAfterSave,
  resolvePendingStatusFromErrorCode,
  sanitizeSefazUrl,
  ShoppingListItem,
  Store,
  SubmitCommunityReportRequest,
  SubmitCommunityReportResponse,
  UnitType,
  UserPrivacyPreferences,
  VoteObservationResultDTO,
  VoteType,
} from "@notacerta/shared";
import { ReceiptSnapshot } from "../domain/ports/IReceiptRepository";
import { PendingCloudSyncItem } from "../domain/ports/ISyncQueueRepository";
import {
  getCurrentCoordinates,
  UserCoordinates,
} from "../infrastructure/location/userLocationService";
import { fetchSefazHtmlDirect } from "../infrastructure/sefaz/sefazDirectFetcher";
import { createRepositories } from "../infrastructure/sqlite/sqliteRepositories";
import { SupabaseCommunityGateway } from "../infrastructure/supabase/supabaseCommunityGateway";
import {
  DemoOfflineNfceGateway,
  NfceGatewayError,
  SupabaseNfceGateway,
} from "../infrastructure/supabase/supabaseNfceGateway";
import { SupabaseSyncAdapter } from "../infrastructure/supabase/supabaseSyncAdapter";
import { telemetry } from "../infrastructure/telemetry/telemetryService";
import { useAuth } from "./AuthContext";
import { useSefazWebView } from "./SefazWebViewContext";

export type ExtractPayloadOutcome =
  | { kind: "duplicate"; receiptId: string }
  | { kind: "draft"; draft: ReceiptDraft; meta: ExtractNfceMeta }
  | { kind: "queued"; pending: PendingExtraction };

interface PendingReceiptSyncPayload {
  store: Store;
  receipt: Receipt;
  items: ReceiptItem[];
}

interface DataContextValue extends ReceiptSnapshot {
  shoppingList: ShoppingListItem[];
  pendingQueue: PendingExtraction[];
  pendingSyncCount: number;
  preferences: UserPrivacyPreferences;
  contributionImpact: ContributionImpactDTO;
  favoriteStores: CommunityStoreSummary[];
  isPullSyncing: boolean;
  lastSyncedAt: string | null;
  userCoords: UserCoordinates | null;
  geoFilter: GeoFilterParams;
  nearbyPromotions: NearbyPromotionDTO[];
  isPromotionsLoading: boolean;
  availablePeriods: AvailablePeriod[];
  selectedPeriod: PeriodFilter;
  setSelectedPeriod: (period: PeriodFilter) => void;
  dashboardData: PeriodDashboardData;
  isDashboardLoading: boolean;
  dataVersion: number;
  getReceiptsPage: (query: ReceiptPageQuery) => Promise<PaginatedReceiptsResult>;
  getReceiptItemsPage: (
    query: ReceiptPageQuery
  ) => Promise<PaginatedReceiptItemsResult>;
  getExportDataByPeriod: (period: PeriodFilter) => Promise<PeriodExportData>;
  isLoading: boolean;
  initError: string | null;
  retryInit: () => Promise<void>;
  retryPendingCloudSync: () => Promise<void>;
  pullCloudReceipts: (
    forceFull?: boolean
  ) => Promise<{ applied: number; deleted: number }>;
  updatePreferences: (patch: Partial<UserPrivacyPreferences>) => Promise<void>;
  refreshCommunityProfile: () => Promise<void>;
  requestUserLocation: () => Promise<UserCoordinates | null>;
  refreshNearbyPromotions: (
    category?: CategoryName | null
  ) => Promise<NearbyPromotionDTO[]>;
  compareCommunityProduct: (
    canonicalKey: string,
    options?: { variantKey?: string | null; level?: "canonical" | "variant" }
  ) => Promise<CommunityPriceComparisonDTO | null>;
  getCommunityCatalog: (
    search?: string,
    limit?: number
  ) => Promise<CommunityCatalogItemDTO[]>;
  getCommunityBestOffersForList: (
    canonicalKeys: string[]
  ) => Promise<CommunityBestOfferDTO[]>;
  getReceiptXray: (accessKey: string) => Promise<ReceiptXrayDTO | null>;
  getNearbyStores: (search?: string) => Promise<NearbyStoreDTO[]>;
  ocrPriceLabel: (payload: OcrLabelRequest) => Promise<OcrLabelResponse>;
  submitCommunityPriceReport: (
    payload: SubmitCommunityReportRequest
  ) => Promise<SubmitCommunityReportResponse>;
  votePriceObservation: (
    observationId: number,
    voteType: VoteType
  ) => Promise<VoteObservationResultDTO>;
  suggestCatalogMerge: (input: CatalogMergeSuggestionInput) => Promise<number>;
  toggleFavoriteStore: (store: CommunityStoreSummary) => Promise<void>;
  searchCommunityStores: (query: string) => Promise<CommunityStoreSummary[]>;
  extractToDraft: (
    qrPayload: string,
    source?: "qrcode" | "manual",
    forceRefresh?: boolean
  ) => Promise<ExtractPayloadOutcome>;
  confirmAndSaveDraft: (draft: ReceiptDraft, extractionMode: Receipt["extractionMode"]) => Promise<string>;
  deleteReceipt: (receiptId: string) => Promise<void>;
  retryPendingItem: (pendingId: string) => Promise<ExtractPayloadOutcome>;
  dismissPendingItem: (pendingId: string) => Promise<void>;
  dismissAllPendingItems: () => Promise<void>;
  updateItemCategory: (itemId: string, category: CategoryName) => Promise<void>;
  toggleShoppingItem: (itemId: string) => Promise<void>;
  addShoppingItem: (input: { label: string; quantity: number; unit: UnitType }) => Promise<void>;
  removeShoppingItem: (itemId: string) => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { identity } = useAuth();
  const sefazWebView = useSefazWebView();
  const repos = useMemo(() => createRepositories(), []);
  const cloudSync = useMemo(() => new SupabaseSyncAdapter(), []);
  const communityGateway = useMemo(() => new SupabaseCommunityGateway(), []);
  const remoteGateway = useMemo(() => new SupabaseNfceGateway(), []);
  const demoGateway = useMemo(() => new DemoOfflineNfceGateway(), []);

  const [isLoading, setIsLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ReceiptSnapshot>({
    stores: [],
    receipts: [],
    items: [],
    canonicalProducts: [],
    aliases: [],
  });
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>([]);
  const [pendingQueue, setPendingQueue] = useState<PendingExtraction[]>([]);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [preferences, setPreferences] = useState<UserPrivacyPreferences>(
    DEFAULT_USER_PRIVACY_PREFERENCES
  );
  const [contributionImpact, setContributionImpact] =
    useState<ContributionImpactDTO>({
      nfceObservationsCount: 0,
      manualReportsCount: 0,
      totalConfirmationsReceived: 0,
    });
  const [favoriteStores, setFavoriteStores] = useState<CommunityStoreSummary[]>(
    []
  );
  const [isPullSyncing, setIsPullSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [userCoords, setUserCoords] = useState<UserCoordinates | null>(null);
  const [nearbyPromotions, setNearbyPromotions] = useState<NearbyPromotionDTO[]>(
    []
  );
  const [isPromotionsLoading, setIsPromotionsLoading] = useState(false);
  const [availablePeriods, setAvailablePeriods] = useState<AvailablePeriod[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodFilter>("all");
  const [dashboardData, setDashboardData] = useState<PeriodDashboardData>({
    summary: { totalAmount: 0, receiptCount: 0, itemCount: 0, averageTicket: 0 },
    categories: [],
    recentReceipts: [],
  });
  const [isDashboardLoading, setIsDashboardLoading] = useState(true);
  const [dataVersion, setDataVersion] = useState(0);
  const hasInitializedPeriodRef = useRef(false);
  const syncingRef = useRef(false);
  const initialPulledUserRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const [recSnap, periods, sl, queue, syncQueue] = await Promise.all([
      repos.receiptRepo.getSnapshot(),
      repos.receiptRepo.getAvailablePeriods(),
      repos.shoppingListRepo.getAll(),
      repos.offlineQueueRepo.getAll(),
      repos.syncQueueRepo.getAll(),
    ]);
    setSnapshot(recSnap);
    setAvailablePeriods(periods);
    setSelectedPeriod((prev) => {
      if (!hasInitializedPeriodRef.current) {
        hasInitializedPeriodRef.current = true;
        return resolveDefaultPeriod(periods);
      }
      return reconcileSelectedPeriod(prev, periods);
    });
    setShoppingList(sl);
    setPendingQueue(queue);
    setPendingSyncCount(syncQueue.length);
    setDataVersion((v) => v + 1);
  }, [repos]);

  useEffect(() => {
    if (isLoading) return;
    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setIsDashboardLoading(true);
      try {
        const data = await repos.receiptRepo.getDashboardByPeriod(
          selectedPeriod,
          4
        );
        if (!cancelled) {
          setDashboardData(data);
        }
      } finally {
        if (!cancelled) {
          setIsDashboardLoading(false);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLoading, repos, selectedPeriod, dataVersion]);

  const getReceiptsPage = useCallback(
    (query: ReceiptPageQuery) => repos.receiptRepo.getReceiptsPage(query),
    [repos]
  );

  const getReceiptItemsPage = useCallback(
    (query: ReceiptPageQuery) => repos.receiptRepo.getReceiptItemsPage(query),
    [repos]
  );

  const getExportDataByPeriod = useCallback(
    (period: PeriodFilter) => repos.receiptRepo.getExportDataByPeriod(period),
    [repos]
  );

  const initializeRepositories = useCallback(async () => {
    setIsLoading(true);
    setInitError(null);
    try {
      await repos.receiptRepo.init();
      await repos.shoppingListRepo.init();
      await repos.offlineQueueRepo.init();
      await repos.syncQueueRepo.init();
      await repos.metadataRepo.init();
      const [storedPrefsRaw, storedLastSync] = await Promise.all([
        repos.metadataRepo.get("user_preferences"),
        repos.metadataRepo.get("last_pulled_at"),
      ]);
      if (storedPrefsRaw) {
        try {
          const parsed = JSON.parse(storedPrefsRaw) as Partial<UserPrivacyPreferences>;
          setPreferences({
            ...DEFAULT_USER_PRIVACY_PREFERENCES,
            ...parsed,
          });
        } catch {
          // ignore corrupted metadata
        }
      }
      if (storedLastSync) {
        setLastSyncedAt(storedLastSync);
      }
      await refresh();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Não foi possível abrir o banco local.";
      telemetry.captureException(err, {
        area: "sqlite_init",
        severity: "fatal",
        eventName: "sqlite_init_failed",
      });
      setInitError(msg);
    } finally {
      setIsLoading(false);
    }
  }, [repos, refresh]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void initializeRepositories();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initializeRepositories]);

  const retryPendingCloudSync = useCallback(async () => {
    if (!identity || syncingRef.current) return;
    syncingRef.current = true;
    try {
      const items = await repos.syncQueueRepo.getAll();
      for (const entry of items) {
        try {
          if (entry.entityType === "receipt") {
            const payload = JSON.parse(
              entry.payloadJson
            ) as PendingReceiptSyncPayload;
            await cloudSync.syncReceipt(
              identity.userId,
              payload.store,
              payload.receipt,
              payload.items
            );
          } else if (entry.entityType === "delete_receipt") {
            const payload = JSON.parse(entry.payloadJson) as {
              accessKey: string;
            };
            await cloudSync.deleteReceipt(payload.accessKey);
          } else if (entry.entityType === "community_ingest") {
            const payload = JSON.parse(
              entry.payloadJson
            ) as IngestCommunityPricesRequest;
            await cloudSync.ingestCommunityPrices(payload);
          } else if (entry.entityType === "preferences") {
            const payload = JSON.parse(
              entry.payloadJson
            ) as UserPrivacyPreferences;
            await cloudSync.updateUserPreferences(identity.userId, payload);
          } else {
            const payload = JSON.parse(entry.payloadJson) as ShoppingListItem;
            await cloudSync.syncShoppingItem(identity.userId, payload);
          }
          await repos.syncQueueRepo.remove(entry.id);
          telemetry.trackEvent({
            eventName: "cloud_sync_recovered",
            severity: "info",
            area: "cloud_sync",
            metadata: {
              entityType: entry.entityType,
              entityId: entry.entityId,
              retryCount: entry.retryCount + 1,
            },
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Erro ao sincronizar.";
          await repos.syncQueueRepo.markFailed(entry.id, message);
          telemetry.captureException(err, {
            area: "cloud_sync",
            severity: "warn",
            eventName: "cloud_sync_failed",
            extra: {
              entityType: entry.entityType,
              entityId: entry.entityId,
              retryCount: entry.retryCount + 1,
            },
          });
        }
      }
      await refresh();
    } finally {
      syncingRef.current = false;
    }
  }, [cloudSync, identity, refresh, repos]);

  useEffect(() => {
    if (identity && pendingSyncCount > 0) {
      void retryPendingCloudSync();
    }
  }, [identity, pendingSyncCount, retryPendingCloudSync]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active" && identity) {
        void retryPendingCloudSync();
      }
    });
    return () => {
      sub.remove();
    };
  }, [identity, retryPendingCloudSync]);

  const extractToDraft = useCallback(
    async (
      qrPayload: string,
      source: "qrcode" | "manual" = "qrcode",
      forceRefresh = false
    ): Promise<ExtractPayloadOutcome> => {
      const requestId = createRequestId();
      const startedAt = Date.now();
      const normalizedPayload = qrPayload.trim();
      const extractedKey = extractNfceFromQr(normalizedPayload);
      const maskedKey = maskAccessKey(extractedKey?.accessKey);
      const uf = extractedKey?.parsedKey.uf ?? null;

      telemetry.addBreadcrumb("nfce_extraction", "started", {
        requestId,
        source,
        forceRefresh,
        uf,
        maskedKey,
      });

      if (extractedKey) {
        const existing = await repos.receiptRepo.findReceiptByAccessKey(
          extractedKey.accessKey
        );
        if (existing) {
          await repos.offlineQueueRepo.removeByMatch(
            extractedKey.accessKey,
            normalizedPayload
          );
          await refresh();
          telemetry.trackEvent({
            eventName: "nfce_extraction_completed",
            severity: "info",
            area: "nfce_extraction",
            requestId,
            metadata: { outcome: "duplicate", uf, source, durationMs: Date.now() - startedAt },
          });
          return { kind: "duplicate", receiptId: existing.id };
        }
      }

      const gateway = identity ? remoteGateway : demoGateway;
      try {
        let response;
        if (identity) {
          if (!forceRefresh && extractedKey?.accessKey && remoteGateway.checkCache) {
            const cached = await remoteGateway.checkCache(qrPayload, requestId);
            if (cached) {
              if (cached.draft.accessKey) {
                const existingAfter = await repos.receiptRepo.findReceiptByAccessKey(
                  cached.draft.accessKey
                );
                if (existingAfter) {
                  await repos.offlineQueueRepo.removeByMatch(
                    cached.draft.accessKey,
                    normalizedPayload
                  );
                  await refresh();
                  return { kind: "duplicate", receiptId: existingAfter.id };
                }
              }
              telemetry.trackEvent({
                eventName: "nfce_extraction_completed",
                severity: "info",
                area: "nfce_extraction",
                requestId: cached.meta.requestId ?? requestId,
                metadata: {
                  outcome: "draft",
                  cacheHit: true,
                  extractionMode: cached.meta.extractionMode,
                  uf,
                  source,
                  durationMs: Date.now() - startedAt,
                },
              });
              return {
                kind: "draft",
                draft: { ...cached.draft, source },
                meta: { ...cached.meta, requestId: cached.meta.requestId ?? requestId },
              };
            }
          }

          if (sefazWebView.isSupported && extractedKey?.qrUrl) {
            const direct = await fetchSefazHtmlDirect(extractedKey.qrUrl);
            const sanitizedHost = sanitizeSefazUrl(extractedKey.qrUrl);
            const directSeverity = direct.kind === "html" ? "info" : "warn";

            telemetry.addBreadcrumb(
              "sefaz_direct_fetch",
              `direct_${direct.kind}`,
              {
                host: sanitizedHost,
                durationMs: direct.durationMs,
                requestId,
                statusCode: "statusCode" in direct ? (direct.statusCode ?? null) : null,
                reason: direct.kind === "fallback_webview" ? direct.reason : null,
              },
              directSeverity
            );

            telemetry.trackEvent({
              eventName: "sefaz_direct_fetch_completed",
              severity: directSeverity,
              area: "sefaz_direct_fetch",
              requestId,
              errorCode:
                direct.kind === "html"
                  ? undefined
                  : direct.kind === "fallback_webview"
                    ? direct.reason
                    : direct.kind,
              metadata: {
                host: sanitizedHost,
                outcome: direct.kind,
                durationMs: direct.durationMs,
                statusCode:
                  "statusCode" in direct ? (direct.statusCode ?? null) : null,
                reason:
                  direct.kind === "fallback_webview" ? direct.reason : null,
              },
            });

            let clientHtml: string;
            switch (direct.kind) {
              case "html":
                clientHtml = direct.html;
                break;
              case "not_found":
                throw new NfceGatewayError(
                  "SEFAZ_NOT_FOUND",
                  direct.message,
                  requestId
                );
              case "timeout":
                throw new NfceGatewayError(
                  "NETWORK_ERROR",
                  direct.message,
                  requestId
                );
              case "fallback_webview":
                clientHtml = await sefazWebView.fetchHtml(
                  extractedKey.qrUrl,
                  requestId,
                  {
                    initialVisible: direct.promoteImmediately,
                    initialReason:
                      direct.reason === "captcha" ? "captcha" : undefined,
                  }
                );
                break;
            }

            response = await remoteGateway.extract(
              qrPayload,
              forceRefresh,
              clientHtml,
              requestId
            );
          } else {
            response = await remoteGateway.extract(
              qrPayload,
              forceRefresh,
              undefined,
              requestId
            );
          }
        } else {
          response = await gateway.extract(
            qrPayload,
            forceRefresh,
            undefined,
            requestId
          );
        }

        if (response.draft.accessKey) {
          const existingAfter = await repos.receiptRepo.findReceiptByAccessKey(
            response.draft.accessKey
          );
          if (existingAfter) {
            await repos.offlineQueueRepo.removeByMatch(
              response.draft.accessKey,
              normalizedPayload
            );
            await refresh();
            return { kind: "duplicate", receiptId: existingAfter.id };
          }
        }

        const effectiveRequestId = response.meta.requestId ?? requestId;
        telemetry.trackEvent({
          eventName: "nfce_extraction_completed",
          severity: "info",
          area: "nfce_extraction",
          requestId: effectiveRequestId,
          metadata: {
            outcome: "draft",
            cacheHit: response.meta.cacheHit,
            extractionMode: response.meta.extractionMode,
            hasTotalMismatch: response.meta.hasTotalMismatch,
            uf: response.draft.uf,
            source,
            itemsCount: response.draft.items.length,
            durationMs: Date.now() - startedAt,
          },
        });
        return {
          kind: "draft",
          draft: { ...response.draft, source },
          meta: { ...response.meta, requestId: effectiveRequestId },
        };
      } catch (err) {
        const accessKey = extractedKey?.accessKey ?? null;
        if (
          err instanceof NfceGatewayError &&
          (err.code === "NETWORK_ERROR" || err.code === "SEFAZ_UNAVAILABLE")
        ) {
          const existingPending = await repos.offlineQueueRepo.findMatch(
            accessKey,
            normalizedPayload
          );
          const entry: PendingExtraction = {
            id: buildPendingExtractionId(accessKey, existingPending?.id),
            qrPayload: normalizedPayload,
            accessKey,
            status: "pending",
            lastError: err.message,
            capturedAt: new Date().toISOString(),
          };
          await repos.offlineQueueRepo.enqueue(entry);
          await refresh();
          telemetry.trackEvent({
            eventName: "nfce_extraction_queued",
            severity: "warn",
            area: "nfce_extraction",
            requestId: err.requestId ?? requestId,
            errorCode: err.code,
            metadata: { uf, source, durationMs: Date.now() - startedAt },
          });
          return { kind: "queued", pending: entry };
        }
        const errorCode =
          err instanceof NfceGatewayError ? err.code : "UNKNOWN_ERROR";
        const errorMessage = err instanceof Error ? err.message : String(err);
        const existingPending = await repos.offlineQueueRepo.findMatch(
          accessKey,
          normalizedPayload
        );
        if (existingPending) {
          await repos.offlineQueueRepo.updateStatus(
            existingPending.id,
            resolvePendingStatusFromErrorCode(errorCode),
            errorMessage,
            new Date().toISOString()
          );
          await refresh();
        }
        const effectiveRequestId =
          err instanceof NfceGatewayError ? err.requestId ?? requestId : requestId;
        if (errorCode !== "CLIENT_CANCELLED") {
          telemetry.trackEvent({
            eventName: "nfce_extraction_failed",
            severity:
              errorCode === "SEFAZ_CAPTCHA_REQUIRED" ||
              errorCode === "SEFAZ_BLOCKED" ||
              errorCode === "INVALID_QR_PAYLOAD"
                ? "warn"
                : "error",
            area: "nfce_extraction",
            requestId: effectiveRequestId,
            errorCode,
            message: errorMessage,
            metadata: { uf, source, durationMs: Date.now() - startedAt },
          });
        }
        throw err;
      }
    },
    [demoGateway, identity, refresh, remoteGateway, repos, sefazWebView]
  );

  const enqueueSyncFailure = useCallback(
    async (
      entityType: PendingCloudSyncItem["entityType"],
      entityId: string,
      payload: unknown,
      err: unknown
    ) => {
      const errorMessage =
        err instanceof Error ? err.message : "Erro ao sincronizar.";
      telemetry.captureException(err, {
        area: "cloud_sync",
        eventName: "cloud_sync_failed",
        extra: { entityType, entityId },
      });
      await repos.syncQueueRepo.upsert({
        id: `sync-${entityType}-${entityId}`,
        entityType,
        entityId,
        payloadJson: JSON.stringify(payload),
        retryCount: 1,
        lastError: errorMessage,
        updatedAt: new Date().toISOString(),
      });
    },
    [repos]
  );

  const refreshCommunityProfile = useCallback(async () => {
    if (!identity) return;
    try {
      const [remotePrefs, impact, favs] = await Promise.all([
        cloudSync.getUserPreferences(identity.userId),
        cloudSync.getMyContributionImpact().catch(() => null),
        cloudSync.getFavoriteStores(identity.userId).catch(() => null),
      ]);
      setPreferences(remotePrefs);
      await repos.metadataRepo.set(
        "user_preferences",
        JSON.stringify(remotePrefs)
      );
      if (impact) setContributionImpact(impact);
      if (favs) setFavoriteStores(favs);
    } catch (err) {
      telemetry.captureException(err, {
        area: "community_profile",
        severity: "warn",
      });
    }
  }, [cloudSync, identity, repos]);

  const pullCloudReceipts = useCallback(
    async (forceFull = false): Promise<{ applied: number; deleted: number }> => {
      if (!identity) return { applied: 0, deleted: 0 };
      setIsPullSyncing(true);
      try {
        const since = forceFull
          ? null
          : await repos.metadataRepo.get("last_pulled_at");
        const pulled = await cloudSync.pullReceiptsSince(since);
        const result = await repos.receiptRepo.applyPulledReceipts(
          pulled.receipts
        );
        await repos.metadataRepo.set("last_pulled_at", pulled.serverTime);
        setLastSyncedAt(pulled.serverTime);
        if (result.applied > 0 || result.deleted > 0) {
          await refresh();
        }
        return result;
      } finally {
        setIsPullSyncing(false);
      }
    },
    [cloudSync, identity, refresh, repos]
  );

  useEffect(() => {
    if (!identity || isLoading) return;
    if (initialPulledUserRef.current === identity.userId) return;
    initialPulledUserRef.current = identity.userId;
    void refreshCommunityProfile();
    void pullCloudReceipts(false).catch((err) => {
      telemetry.captureException(err, {
        area: "pull_sync",
        severity: "warn",
      });
    });
  }, [identity, isLoading, pullCloudReceipts, refreshCommunityProfile]);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPrivacyPreferences>) => {
      const next: UserPrivacyPreferences = { ...preferences, ...patch };
      setPreferences(next);
      await repos.metadataRepo.set("user_preferences", JSON.stringify(next));
      if (identity) {
        try {
          await cloudSync.updateUserPreferences(identity.userId, next);
        } catch (err) {
          await enqueueSyncFailure("preferences", identity.userId, next, err);
          await refresh();
        }
      }
    },
    [cloudSync, enqueueSyncFailure, identity, preferences, refresh, repos]
  );

  const toggleFavoriteStore = useCallback(
    async (store: CommunityStoreSummary) => {
      if (!identity) return;
      const exists = favoriteStores.some((s) => s.id === store.id);
      if (exists) {
        await cloudSync.removeFavoriteStore(identity.userId, store.id);
        setFavoriteStores((prev) => prev.filter((s) => s.id !== store.id));
      } else {
        await cloudSync.addFavoriteStore(identity.userId, store.id);
        setFavoriteStores((prev) => [...prev, store]);
      }
    },
    [cloudSync, favoriteStores, identity]
  );

  const searchCommunityStores = useCallback(
    async (query: string): Promise<CommunityStoreSummary[]> => {
      if (!identity) return [];
      return cloudSync.searchCommunityStores(query);
    },
    [cloudSync, identity]
  );

  const confirmAndSaveDraft = useCallback(
    async (
      draft: ReceiptDraft,
      extractionMode: Receipt["extractionMode"]
    ): Promise<string> => {
      const existingStore = snapshot.stores.find((s) => s.cnpj === draft.cnpj);
      const store: Store = existingStore ?? {
        id: `store-${draft.cnpj.replace(/\D/g, "") || Date.now()}`,
        cnpj: draft.cnpj,
        name: draft.storeName,
        shortName: draft.storeName.split(" ").slice(0, 2).join(" "),
      };

      const receiptId = `rec-${Date.now()}`;
      const receiptItems: ReceiptItem[] = draft.items.map((it, idx) => ({
        id: `item-${receiptId}-${idx + 1}`,
        receiptId,
        rawName: it.rawName,
        cleanName: it.cleanName,
        normalizedName: it.normalizedName,
        canonicalKey: it.canonicalKey,
        canonicalDisplayName: it.canonicalDisplayName,
        variantKey: it.variantKey ?? null,
        variantDisplayName: it.variantDisplayName ?? null,
        brand: it.brand ?? null,
        packSize: it.packSize ?? null,
        packUnit: it.packUnit ?? null,
        gtinEan: it.gtinEan ?? null,
        lineDiscount: it.lineDiscount ?? 0,
        category: it.category,
        quantity: it.quantity,
        unit: it.unit,
        unitPrice: it.unitPrice,
        totalPrice: it.totalPrice,
        lineIndex: it.lineIndex || idx + 1,
      }));

      const receipt: Receipt = {
        id: receiptId,
        accessKey: draft.accessKey || `manual-${Date.now()}`,
        storeId: store.id,
        purchasedAt: draft.purchasedAt,
        subtotalAmount: draft.subtotalAmount,
        discountAmount: draft.discountAmount,
        totalAmount: draft.paidTotalAmount,
        itemCount: receiptItems.length,
        source: draft.source,
        extractionMode,
      };

      await repos.receiptRepo.saveReceiptWithItems(store, receipt, receiptItems);
      await repos.offlineQueueRepo.removeByMatch(receipt.accessKey);
      if (identity) {
        try {
          await cloudSync.syncReceipt(identity.userId, store, receipt, receiptItems);
        } catch (err) {
          await enqueueSyncFailure(
            "receipt",
            receipt.id,
            { store, receipt, items: receiptItems } satisfies PendingReceiptSyncPayload,
            err
          );
        }

        const keyDigits = receipt.accessKey.replace(/\D/g, "");
        if (
          preferences.sharePricesAnonymously &&
          keyDigits.length === 44 &&
          receiptItems.length > 0
        ) {
          const ingestPayload: IngestCommunityPricesRequest = {
            accessKey: keyDigits,
            cnpj: store.cnpj,
            storeName: store.name,
            storeAddress: draft.storeAddress ?? null,
            purchasedAt: receipt.purchasedAt,
            items: receiptItems.map((it) => ({
              canonicalKey: it.canonicalKey,
              canonicalDisplayName: it.canonicalDisplayName,
              variantKey: it.variantKey ?? null,
              variantDisplayName: it.variantDisplayName ?? null,
              brand: it.brand ?? null,
              packSize: it.packSize ?? null,
              packUnit: it.packUnit ?? null,
              gtinEan: it.gtinEan ?? null,
              category: it.category,
              quantity: it.quantity,
              unit: it.unit,
              unitPrice: it.unitPrice,
              totalPrice: it.totalPrice,
              lineDiscount: it.lineDiscount ?? 0,
            })),
          };
          try {
            const ingestRes = await cloudSync.ingestCommunityPrices(ingestPayload);
            telemetry.trackEvent({
              eventName: "community_ingest_completed",
              severity: "info",
              area: "community_ingest",
              metadata: {
                status: ingestRes.status,
                observationsCreated: ingestRes.observationsCreated,
                promosDetected: ingestRes.promosDetected,
              },
            });
            void refreshCommunityProfile();
          } catch (err) {
            await enqueueSyncFailure(
              "community_ingest",
              keyDigits,
              ingestPayload,
              err
            );
          }
        }
      }
      await refresh();
      const savedYearMonth = extractYearMonthFromIso(receipt.purchasedAt);
      setSelectedPeriod((prev) =>
        resolveNextPeriodAfterSave(prev, savedYearMonth)
      );
      return receiptId;
    },
    [
      cloudSync,
      enqueueSyncFailure,
      identity,
      preferences.sharePricesAnonymously,
      refresh,
      refreshCommunityProfile,
      repos,
      snapshot.stores,
    ]
  );

  const deleteReceipt = useCallback(
    async (receiptId: string) => {
      const deleted = await repos.receiptRepo.deleteReceiptById(receiptId);
      if (deleted && identity) {
        try {
          await cloudSync.deleteReceipt(deleted.accessKey);
        } catch (err) {
          await enqueueSyncFailure(
            "delete_receipt",
            deleted.accessKey,
            { accessKey: deleted.accessKey },
            err
          );
        }
      }
      if (deleted) {
        telemetry.trackEvent({
          eventName: "receipt_deleted",
          severity: "info",
          area: "receipts",
          metadata: { hadCloudSync: Boolean(identity) },
        });
      }
      await refresh();
    },
    [cloudSync, enqueueSyncFailure, identity, refresh, repos]
  );

  const retryPendingItem = useCallback(
    async (pendingId: string): Promise<ExtractPayloadOutcome> => {
      const item = pendingQueue.find((p) => p.id === pendingId);
      if (!item) throw new Error("Item pendente não encontrado.");
      const outcome = await extractToDraft(item.qrPayload, "qrcode");
      if (outcome.kind !== "queued") {
        await repos.offlineQueueRepo.remove(pendingId);
        await repos.offlineQueueRepo.removeByMatch(item.accessKey, item.qrPayload);
        await refresh();
      }
      return outcome;
    },
    [extractToDraft, pendingQueue, refresh, repos]
  );

  const dismissPendingItem = useCallback(
    async (pendingId: string) => {
      const item = pendingQueue.find((p) => p.id === pendingId);
      await repos.offlineQueueRepo.remove(pendingId);
      if (item) {
        await repos.offlineQueueRepo.removeByMatch(item.accessKey, item.qrPayload);
      }
      await refresh();
    },
    [pendingQueue, refresh, repos]
  );

  const dismissAllPendingItems = useCallback(async () => {
    await repos.offlineQueueRepo.clear();
    await refresh();
  }, [refresh, repos]);

  const updateItemCategory = useCallback(
    async (itemId: string, category: CategoryName) => {
      await repos.receiptRepo.updateItemCategory(itemId, category);
      await refresh();
    },
    [refresh, repos]
  );

  const toggleShoppingItem = useCallback(
    async (itemId: string) => {
      const target = shoppingList.find((i) => i.id === itemId);
      if (!target) return;
      await repos.shoppingListRepo.toggle(itemId, !target.checked);
      await refresh();
    },
    [refresh, repos, shoppingList]
  );

  const addShoppingItem = useCallback(
    async (input: { label: string; quantity: number; unit: UnitType }) => {
      const normalized = normalizeProductName(input.label);
      const matchedCanonical = snapshot.canonicalProducts.find(
        (c) =>
          c.canonicalKey === normalized ||
          normalizeProductName(c.displayName).includes(normalized) ||
          normalized.includes(normalizeProductName(c.displayName))
      );
      const item: ShoppingListItem = {
        id: `sl-${Date.now()}`,
        canonicalKey: matchedCanonical?.canonicalKey ?? null,
        label: input.label.trim(),
        quantity: input.quantity,
        unit: input.unit,
        checked: false,
        createdAt: new Date().toISOString(),
      };
      await repos.shoppingListRepo.add(item);
      if (identity) {
        try {
          await cloudSync.syncShoppingItem(identity.userId, item);
        } catch (err) {
          await enqueueSyncFailure("shopping_item", item.id, item, err);
        }
      }
      await refresh();
    },
    [cloudSync, enqueueSyncFailure, identity, refresh, repos, snapshot.canonicalProducts]
  );

  const removeShoppingItem = useCallback(
    async (itemId: string) => {
      await repos.shoppingListRepo.remove(itemId);
      await refresh();
    },
    [refresh, repos]
  );

  const geoFilter = useMemo<GeoFilterParams>(
    () => ({
      lat: userCoords?.lat ?? null,
      lng: userCoords?.lng ?? null,
      radiusKm: preferences.preferredRadiusKm,
      city: preferences.preferredCity,
      uf: preferences.preferredUf,
    }),
    [
      preferences.preferredCity,
      preferences.preferredRadiusKm,
      preferences.preferredUf,
      userCoords,
    ]
  );

  const requestUserLocation = useCallback(async (): Promise<UserCoordinates | null> => {
    const coords = await getCurrentCoordinates(true);
    if (coords) setUserCoords(coords);
    return coords;
  }, []);

  const refreshNearbyPromotions = useCallback(
    async (category?: CategoryName | null): Promise<NearbyPromotionDTO[]> => {
      if (!identity) {
        setNearbyPromotions([]);
        return [];
      }
      setIsPromotionsLoading(true);
      try {
        const list = await communityGateway.getNearbyPromotions(geoFilter, {
          category: category ?? null,
          limit: 20,
        });
        if (!category) {
          setNearbyPromotions(list);
        }
        return list;
      } catch (err) {
        telemetry.captureException(err, {
          area: "community_radar",
          severity: "warn",
        });
        return [];
      } finally {
        setIsPromotionsLoading(false);
      }
    },
    [communityGateway, geoFilter, identity]
  );

  useEffect(() => {
    if (!identity || isLoading) return;
    void getCurrentCoordinates(false).then((coords) => {
      if (coords) setUserCoords(coords);
    });
  }, [identity, isLoading]);

  useEffect(() => {
    if (!identity || isLoading) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void refreshNearbyPromotions(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [identity, isLoading, refreshNearbyPromotions]);

  const compareCommunityProduct = useCallback(
    async (
      canonicalKey: string,
      options?: { variantKey?: string | null; level?: "canonical" | "variant" }
    ): Promise<CommunityPriceComparisonDTO | null> => {
      if (!identity) return null;
      return communityGateway.compareCommunityPrices(
        canonicalKey,
        geoFilter,
        options
      );
    },
    [communityGateway, geoFilter, identity]
  );

  const getCommunityCatalog = useCallback(
    async (search?: string, limit = 30): Promise<CommunityCatalogItemDTO[]> => {
      if (!identity) return [];
      return communityGateway.getCommunityCatalog(search, limit);
    },
    [communityGateway, identity]
  );

  const getCommunityBestOffersForList = useCallback(
    async (canonicalKeys: string[]): Promise<CommunityBestOfferDTO[]> => {
      if (!identity || canonicalKeys.length === 0) return [];
      return communityGateway.getCommunityBestOffersBatch(
        canonicalKeys,
        geoFilter
      );
    },
    [communityGateway, geoFilter, identity]
  );

  const getReceiptXray = useCallback(
    async (accessKey: string): Promise<ReceiptXrayDTO | null> => {
      if (!identity || accessKey.replace(/\D/g, "").length !== 44) return null;
      return communityGateway.getReceiptXray(accessKey, geoFilter);
    },
    [communityGateway, geoFilter, identity]
  );

  const getNearbyStores = useCallback(
    async (search?: string): Promise<NearbyStoreDTO[]> => {
      if (!identity) return [];
      return communityGateway.getNearbyStores(geoFilter, search);
    },
    [communityGateway, geoFilter, identity]
  );

  const ocrPriceLabel = useCallback(
    async (payload: OcrLabelRequest): Promise<OcrLabelResponse> => {
      if (!identity) {
        throw new Error("Faça login para ler etiquetas de gôndola.");
      }
      return communityGateway.ocrPriceLabel(payload);
    },
    [communityGateway, identity]
  );

  const submitCommunityPriceReport = useCallback(
    async (
      payload: SubmitCommunityReportRequest
    ): Promise<SubmitCommunityReportResponse> => {
      if (!identity) {
        throw new Error("Faça login para publicar preços.");
      }
      const res = await communityGateway.submitCommunityPriceReport(payload);
      telemetry.trackEvent({
        eventName: "manual_price_report_submitted",
        severity: "info",
        area: "community_report",
        metadata: {
          isPromo: payload.isPromo,
          hasLabelPhoto: Boolean(payload.hasLabelPhoto),
        },
      });
      void refreshNearbyPromotions(null);
      void refreshCommunityProfile();
      return res;
    },
    [communityGateway, identity, refreshCommunityProfile, refreshNearbyPromotions]
  );

  const votePriceObservation = useCallback(
    async (
      observationId: number,
      voteType: VoteType
    ): Promise<VoteObservationResultDTO> => {
      if (!identity) {
        throw new Error("Faça login para votar.");
      }
      const res = await communityGateway.votePriceObservation(observationId, voteType);
      telemetry.trackEvent({
        eventName: "price_observation_voted",
        severity: "info",
        area: "community_vote",
        metadata: {
          voteType,
          resultingStatus: res.status,
        },
      });
      return res;
    },
    [communityGateway, identity]
  );

  const suggestCatalogMerge = useCallback(
    async (input: CatalogMergeSuggestionInput): Promise<number> => {
      if (!identity) {
        throw new Error("Faça login para reportar erro de produto.");
      }
      const id = await communityGateway.suggestCatalogMerge(input);
      telemetry.trackEvent({
        eventName: "catalog_merge_suggested",
        severity: "info",
        area: "community_catalog",
        metadata: { entityType: input.entityType },
      });
      return id;
    },
    [communityGateway, identity]
  );

  return (
    <DataContext.Provider
      value={{
        ...snapshot,
        shoppingList,
        pendingQueue,
        pendingSyncCount,
        preferences,
        contributionImpact,
        favoriteStores,
        isPullSyncing,
        lastSyncedAt,
        userCoords,
        geoFilter,
        nearbyPromotions,
        isPromotionsLoading,
        availablePeriods,
        selectedPeriod,
        setSelectedPeriod,
        dashboardData,
        isDashboardLoading,
        dataVersion,
        getReceiptsPage,
        getReceiptItemsPage,
        getExportDataByPeriod,
        isLoading,
        initError,
        retryInit: initializeRepositories,
        retryPendingCloudSync,
        pullCloudReceipts,
        updatePreferences,
        refreshCommunityProfile,
        requestUserLocation,
        refreshNearbyPromotions,
        compareCommunityProduct,
        getCommunityCatalog,
        getCommunityBestOffersForList,
        getReceiptXray,
        getNearbyStores,
        ocrPriceLabel,
        submitCommunityPriceReport,
        votePriceObservation,
        suggestCatalogMerge,
        toggleFavoriteStore,
        searchCommunityStores,
        extractToDraft,
        confirmAndSaveDraft,
        deleteReceipt,
        retryPendingItem,
        dismissPendingItem,
        dismissAllPendingItems,
        updateItemCategory,
        toggleShoppingItem,
        addShoppingItem,
        removeShoppingItem,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useAppData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useAppData deve ser usado dentro de DataProvider.");
  return ctx;
}
