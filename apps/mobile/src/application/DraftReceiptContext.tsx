import React, { createContext, useCallback, useContext, useState } from "react";
import {
  CategoryName,
  ExtractNfceMeta,
  ReceiptDraft,
} from "@notacerta/shared";

interface ActiveDraft {
  draft: ReceiptDraft;
  meta: ExtractNfceMeta;
}

interface DraftReceiptContextValue {
  activeDraft: ActiveDraft | null;
  setDraft: (draft: ReceiptDraft, meta: ExtractNfceMeta) => void;
  updateDraftItemCategory: (lineIndex: number, category: CategoryName) => void;
  updateDraftItemName: (lineIndex: number, cleanName: string) => void;
  clearDraft: () => void;
}

const DraftReceiptContext = createContext<DraftReceiptContextValue | null>(null);

export function DraftReceiptProvider({ children }: { children: React.ReactNode }) {
  const [activeDraft, setActiveDraft] = useState<ActiveDraft | null>(null);

  const setDraft = useCallback((draft: ReceiptDraft, meta: ExtractNfceMeta) => {
    setActiveDraft({ draft, meta });
  }, []);

  const updateDraftItemCategory = useCallback(
    (lineIndex: number, category: CategoryName) => {
      setActiveDraft((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          draft: {
            ...prev.draft,
            items: prev.draft.items.map((it) =>
              it.lineIndex === lineIndex ? { ...it, category } : it
            ),
          },
        };
      });
    },
    []
  );

  const updateDraftItemName = useCallback(
    (lineIndex: number, cleanName: string) => {
      setActiveDraft((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          draft: {
            ...prev.draft,
            items: prev.draft.items.map((it) =>
              it.lineIndex === lineIndex ? { ...it, cleanName } : it
            ),
          },
        };
      });
    },
    []
  );

  const clearDraft = useCallback(() => {
    setActiveDraft(null);
  }, []);

  return (
    <DraftReceiptContext.Provider
      value={{
        activeDraft,
        setDraft,
        updateDraftItemCategory,
        updateDraftItemName,
        clearDraft,
      }}
    >
      {children}
    </DraftReceiptContext.Provider>
  );
}

export function useDraftReceipt(): DraftReceiptContextValue {
  const ctx = useContext(DraftReceiptContext);
  if (!ctx) {
    throw new Error("useDraftReceipt deve ser usado dentro de DraftReceiptProvider.");
  }
  return ctx;
}
