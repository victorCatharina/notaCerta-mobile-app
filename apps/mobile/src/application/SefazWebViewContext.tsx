import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import { Platform } from "react-native";
import { sanitizeSefazUrl } from "@notacerta/shared";
import { NfceGatewayError } from "../infrastructure/supabase/supabaseNfceGateway";
import { telemetry } from "../infrastructure/telemetry/telemetryService";
import {
  SefazWebViewModal,
  SefazWebViewResult,
  SefazWebViewSession,
} from "../presentation/components/SefazWebViewModal";

interface SefazWebViewOptions {
  initialVisible?: boolean;
  initialReason?: "captcha" | "slow";
}

interface SefazWebViewContextValue {
  isSupported: boolean;
  fetchHtml: (
    url: string,
    requestId?: string,
    options?: SefazWebViewOptions
  ) => Promise<string>;
}

interface PendingPromise {
  resolve: (html: string) => void;
  reject: (err: Error) => void;
  startedAt: number;
  url: string;
  requestId?: string;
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

    const durationMs = Date.now() - pending.startedAt;
    const severity =
      result.kind === "html" || result.kind === "cancelled"
        ? result.meta.wasPromoted && result.meta.promoteReason === "captcha"
          ? "warn"
          : "info"
        : result.kind === "not_found"
          ? "warn"
          : "error";

    telemetry.addBreadcrumb(
      "sefaz_webview",
      `webview_${result.kind}`,
      {
        host: sanitizeSefazUrl(pending.url),
        durationMs,
        requestId: pending.requestId,
        wasPromoted: result.meta.wasPromoted,
        promoteReason: result.meta.promoteReason,
        captureMethod: result.meta.captureMethod,
      },
      severity
    );

    telemetry.trackEvent({
      eventName: "sefaz_webview_completed",
      severity,
      area: "sefaz_webview",
      requestId: pending.requestId,
      errorCode: result.kind === "html" ? undefined : result.kind,
      metadata: {
        host: sanitizeSefazUrl(pending.url),
        durationMs,
        outcome: result.kind,
        wasPromoted: result.meta.wasPromoted,
        promoteReason: result.meta.promoteReason,
        captureMethod: result.meta.captureMethod,
        statusCode: result.meta.statusCode ?? null,
        nativeErrorCode: result.meta.nativeErrorCode ?? null,
        nativeErrorDesc: result.meta.nativeErrorDesc ?? null,
      },
    });

    switch (result.kind) {
      case "html":
        pending.resolve(result.html);
        break;
      case "cancelled":
        pending.reject(
          new NfceGatewayError(
            "CLIENT_CANCELLED",
            "Consulta na SEFAZ cancelada.",
            pending.requestId
          )
        );
        break;
      case "not_found":
        pending.reject(
          new NfceGatewayError(
            "SEFAZ_NOT_FOUND",
            result.message,
            pending.requestId
          )
        );
        break;
      case "blocked":
        pending.reject(
          new NfceGatewayError(
            "SEFAZ_BLOCKED",
            result.message,
            pending.requestId
          )
        );
        break;
      case "network_error":
        pending.reject(
          new NfceGatewayError(
            "NETWORK_ERROR",
            result.message,
            pending.requestId
          )
        );
        break;
    }
  }, []);

  const fetchHtml = useCallback(
    (
      url: string,
      requestId?: string,
      options?: SefazWebViewOptions
    ): Promise<string> => {
      if (!isSupported) {
        return Promise.reject(
          new NfceGatewayError(
            "SEFAZ_UNAVAILABLE",
            "WebView não suportado nesta plataforma.",
            requestId
          )
        );
      }

      if (pendingRef.current) {
        pendingRef.current.reject(
          new NfceGatewayError(
            "CLIENT_CANCELLED",
            "Consulta anterior substituída por uma nova leitura.",
            pendingRef.current.requestId
          )
        );
        pendingRef.current = null;
      }

      const id = nextIdRef.current++;
      return new Promise<string>((resolve, reject) => {
        pendingRef.current = {
          resolve,
          reject,
          startedAt: Date.now(),
          url,
          requestId,
        };
        setSession({
          id,
          url,
          requestId,
          initialVisible: options?.initialVisible,
          initialReason: options?.initialReason,
        });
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
