import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import { Platform } from "react-native";
import { NfceGatewayError } from "../infrastructure/supabase/supabaseNfceGateway";
import {
  SefazWebViewModal,
  SefazWebViewResult,
  SefazWebViewSession,
} from "../presentation/components/SefazWebViewModal";

interface SefazWebViewContextValue {
  isSupported: boolean;
  fetchHtml: (url: string) => Promise<string>;
}

interface PendingPromise {
  resolve: (html: string) => void;
  reject: (err: Error) => void;
}

const SefazWebViewContext = createContext<SefazWebViewContextValue | null>(null);

export function SefazWebViewProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const isSupported = Platform.OS === "ios" || Platform.OS === "android";
  const [session, setSession] = useState<SefazWebViewSession | null>(null);
  const nextIdRef = useRef(1);
  const pendingRef = useRef<PendingPromise | null>(null);

  const handleComplete = useCallback((result: SefazWebViewResult) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setSession(null);

    if (!pending) return;

    switch (result.kind) {
      case "html":
        pending.resolve(result.html);
        break;
      case "cancelled":
        pending.reject(
          new NfceGatewayError(
            "CLIENT_CANCELLED",
            "Consulta na SEFAZ cancelada."
          )
        );
        break;
      case "not_found":
        pending.reject(
          new NfceGatewayError("SEFAZ_NOT_FOUND", result.message)
        );
        break;
      case "blocked":
        pending.reject(new NfceGatewayError("SEFAZ_BLOCKED", result.message));
        break;
      case "network_error":
        pending.reject(
          new NfceGatewayError("NETWORK_ERROR", result.message)
        );
        break;
    }
  }, []);

  const fetchHtml = useCallback(
    (url: string): Promise<string> => {
      if (!isSupported) {
        return Promise.reject(
          new NfceGatewayError(
            "SEFAZ_UNAVAILABLE",
            "WebView não suportado nesta plataforma."
          )
        );
      }

      if (pendingRef.current) {
        pendingRef.current.reject(
          new NfceGatewayError(
            "CLIENT_CANCELLED",
            "Consulta anterior substituída por uma nova leitura."
          )
        );
        pendingRef.current = null;
      }

      const id = nextIdRef.current++;
      return new Promise<string>((resolve, reject) => {
        pendingRef.current = { resolve, reject };
        setSession({ id, url });
      });
    },
    [isSupported]
  );

  return (
    <SefazWebViewContext.Provider value={{ isSupported, fetchHtml }}>
      {children}
      {isSupported && (
        <SefazWebViewModal session={session} onComplete={handleComplete} />
      )}
    </SefazWebViewContext.Provider>
  );
}

export function useSefazWebView(): SefazWebViewContextValue {
  const ctx = useContext(SefazWebViewContext);
  if (!ctx) {
    throw new Error(
      "useSefazWebView deve ser usado dentro de SefazWebViewProvider."
    );
  }
  return ctx;
}
