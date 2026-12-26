import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  CategoryName,
  ExtractNfceMeta,
  extractNfceFromQr,
  normalizeProductName,
  PendingExtraction,
  Receipt,
  ReceiptDraft,
  ReceiptItem,
  ShoppingListItem,
  Store,
  UnitType,
} from "@notacerta/shared";
import { ReceiptSnapshot } from "../domain/ports/IReceiptRepository";
import { createRepositories } from "../infrastructure/sqlite/sqliteRepositories";
import {
  DemoOfflineNfceGateway,
  NfceGatewayError,
  SupabaseNfceGateway,
} from "../infrastructure/supabase/supabaseNfceGateway";
import { SupabaseSyncAdapter } from "../infrastructure/supabase/supabaseSyncAdapter";
import { useAuth } from "./AuthContext";
import { useSefazWebView } from "./SefazWebViewContext";

export type ExtractPayloadOutcome =
  | { kind: "duplicate"; receiptId: string }
  | { kind: "draft"; draft: ReceiptDraft; meta: ExtractNfceMeta }
  | { kind: "queued"; pending: PendingExtraction };

interface DataContextValue extends ReceiptSnapshot {
  shoppingList: ShoppingListItem[];
  pendingQueue: PendingExtraction[];
  isLoading: boolean;
  extractToDraft: (
    qrPayload: string,
    source?: "qrcode" | "manual",
    forceRefresh?: boolean
  ) => Promise<ExtractPayloadOutcome>;
  confirmAndSaveDraft: (draft: ReceiptDraft, extractionMode: Receipt["extractionMode"]) => Promise<string>;
  retryPendingItem: (pendingId: string) => Promise<ExtractPayloadOutcome>;
  dismissPendingItem: (pendingId: string) => Promise<void>;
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
  const remoteGateway = useMemo(() => new SupabaseNfceGateway(), []);
  const demoGateway = useMemo(() => new DemoOfflineNfceGateway(), []);

  const [isLoading, setIsLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<ReceiptSnapshot>({
    stores: [],
    receipts: [],
    items: [],
    canonicalProducts: [],
    aliases: [],
  });
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>([]);
  const [pendingQueue, setPendingQueue] = useState<PendingExtraction[]>([]);

  const refresh = useCallback(async () => {
    const [recSnap, sl, queue] = await Promise.all([
      repos.receiptRepo.getSnapshot(),
      repos.shoppingListRepo.getAll(),
      repos.offlineQueueRepo.getAll(),
    ]);
    setSnapshot(recSnap);
    setShoppingList(sl);
    setPendingQueue(queue);
  }, [repos]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await repos.receiptRepo.init();
        await repos.shoppingListRepo.init();
        await repos.offlineQueueRepo.init();
        if (active) await refresh();
      } catch (err) {
        console.error("Failed to initialize local repositories:", err);
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [repos, refresh]);

  const extractToDraft = useCallback(
    async (
      qrPayload: string,
      source: "qrcode" | "manual" = "qrcode",
      forceRefresh = false
    ): Promise<ExtractPayloadOutcome> => {
      const extractedKey = extractNfceFromQr(qrPayload);
      if (extractedKey) {
        const existing = await repos.receiptRepo.findReceiptByAccessKey(
          extractedKey.accessKey
        );
        if (existing) {
          return { kind: "duplicate", receiptId: existing.id };
        }
      }

      const gateway = identity ? remoteGateway : demoGateway;
      try {
        let response;
        if (identity) {
          if (!forceRefresh && extractedKey?.accessKey && remoteGateway.checkCache) {
            const cached = await remoteGateway.checkCache(qrPayload);
            if (cached) {
              if (cached.draft.accessKey) {
                const existingAfter = await repos.receiptRepo.findReceiptByAccessKey(
                  cached.draft.accessKey
                );
                if (existingAfter) {
                  return { kind: "duplicate", receiptId: existingAfter.id };
                }
              }
              return {
                kind: "draft",
                draft: { ...cached.draft, source },
                meta: cached.meta,
              };
            }
          }

          if (sefazWebView.isSupported && extractedKey?.qrUrl) {
            const clientHtml = await sefazWebView.fetchHtml(extractedKey.qrUrl);
            response = await remoteGateway.extract(
              qrPayload,
              forceRefresh,
              clientHtml
            );
          } else {
            response = await remoteGateway.extract(qrPayload, forceRefresh);
          }
        } else {
          response = await gateway.extract(qrPayload, forceRefresh);
        }

        if (response.draft.accessKey) {
          const existingAfter = await repos.receiptRepo.findReceiptByAccessKey(
            response.draft.accessKey
          );
          if (existingAfter) {
            return { kind: "duplicate", receiptId: existingAfter.id };
          }
        }
        return {
          kind: "draft",
          draft: { ...response.draft, source },
          meta: response.meta,
        };
      } catch (err) {
        if (
          err instanceof NfceGatewayError &&
          (err.code === "NETWORK_ERROR" || err.code === "SEFAZ_UNAVAILABLE")
        ) {
          const entry: PendingExtraction = {
            id: `pend-${Date.now()}`,
            qrPayload: qrPayload.trim(),
            accessKey: extractedKey?.accessKey ?? null,
            status: "pending",
            lastError: err.message,
            capturedAt: new Date().toISOString(),
          };
          await repos.offlineQueueRepo.enqueue(entry);
          await refresh();
          return { kind: "queued", pending: entry };
        }
        throw err;
      }
    },
    [demoGateway, identity, refresh, remoteGateway, repos, sefazWebView]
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
      if (identity) {
        await cloudSync.syncReceipt(identity.userId, store, receipt, receiptItems).catch(() => {});
      }
      await refresh();
      return receiptId;
    },
    [cloudSync, identity, refresh, repos, snapshot.stores]
  );

  const retryPendingItem = useCallback(
    async (pendingId: string): Promise<ExtractPayloadOutcome> => {
      const item = pendingQueue.find((p) => p.id === pendingId);
      if (!item) throw new Error("Item pendente não encontrado.");
      const outcome = await extractToDraft(item.qrPayload, "qrcode");
      if (outcome.kind !== "queued") {
        await repos.offlineQueueRepo.remove(pendingId);
        await refresh();
      }
      return outcome;
    },
    [extractToDraft, pendingQueue, refresh, repos]
  );

  const dismissPendingItem = useCallback(
    async (pendingId: string) => {
      await repos.offlineQueueRepo.remove(pendingId);
      await refresh();
    },
    [refresh, repos]
  );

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
        await cloudSync.syncShoppingItem(identity.userId, item).catch(() => {});
      }
      await refresh();
    },
    [cloudSync, identity, refresh, repos, snapshot.canonicalProducts]
  );

  const removeShoppingItem = useCallback(
    async (itemId: string) => {
      await repos.shoppingListRepo.remove(itemId);
      await refresh();
    },
    [refresh, repos]
  );

  return (
    <DataContext.Provider
      value={{
        ...snapshot,
        shoppingList,
        pendingQueue,
        isLoading,
        extractToDraft,
        confirmAndSaveDraft,
        retryPendingItem,
        dismissPendingItem,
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
