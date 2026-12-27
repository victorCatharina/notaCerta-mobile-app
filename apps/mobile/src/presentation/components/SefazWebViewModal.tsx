import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import WebView, { WebViewMessageEvent } from "react-native-webview";
import { normalizeSefazUrl } from "@notacerta/shared";
import { tokens } from "../theme/tokens";

export interface SefazWebViewSession {
  id: number;
  url: string;
  requestId?: string;
  initialVisible?: boolean;
  initialReason?: "captcha" | "slow";
}

export interface SefazWebViewTelemetryMeta {
  wasPromoted: boolean;
  promoteReason: "captcha" | "slow" | null;
  captureMethod: "auto" | "manual" | null;
  statusCode?: number;
  nativeErrorCode?: number;
  nativeErrorDesc?: string;
}

export type SefazWebViewResult =
  | { kind: "html"; html: string; meta: SefazWebViewTelemetryMeta }
  | { kind: "not_found"; message: string; meta: SefazWebViewTelemetryMeta }
  | { kind: "blocked"; message: string; meta: SefazWebViewTelemetryMeta }
  | { kind: "network_error"; message: string; meta: SefazWebViewTelemetryMeta }
  | { kind: "cancelled"; meta: SefazWebViewTelemetryMeta };

const HIDDEN_PROMOTE_TIMEOUT_MS = 8000;
const HARD_TIMEOUT_MS = 90000;

const DOM_WATCHER_SCRIPT = `
(function() {
  if (window.__notacertaWatcher) return;
  window.__notacertaWatcher = true;

  var blockedSince = null;
  var notifiedCaptcha = false;

  function post(payload) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  var interval = setInterval(function() {
    try {
      var docEl = document.documentElement;
      var html = docEl ? docEl.outerHTML : "";
      var bodyText = document.body ? (document.body.innerText || "") : "";
      var lowerText = bodyText.toLowerCase();

      var hasTabResult = document.querySelectorAll('#tabResult tr').length > 0;
      var hasTxtTit = document.querySelector('.txtTit') !== null &&
        (document.querySelector('.valor') !== null || document.querySelector('.RvlUnit') !== null);
      var hasAltTable = document.querySelector('#myTable tr, table.table tr, .table-produtos tr') !== null &&
        /valor\\s*(a\\s*pagar|total)/i.test(bodyText) &&
        /cnpj/i.test(bodyText);
      var hasGenericReceipt = bodyText.length > 300 &&
        /cnpj/i.test(bodyText) &&
        /(valor\\s*a\\s*pagar|valor\\s*total|qtd\\.?\\s*total\\s*de\\s*itens)/i.test(bodyText) &&
        /(\\d{4}\\s*){11}/.test(bodyText);

      if (hasTabResult || hasTxtTit || hasAltTable || hasGenericReceipt) {
        clearInterval(interval);
        post({ type: "RECEIPT_READY", html: html });
        return;
      }

      var hasCaptchaEl = document.querySelector(
        '.g-recaptcha, #recaptcha, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .h-captcha, .cf-turnstile'
      ) !== null;
      var hasCaptchaText =
        lowerText.indexOf('digite os caracteres') !== -1 ||
        lowerText.indexOf('não sou um robô') !== -1 ||
        lowerText.indexOf('nao sou um robo') !== -1 ||
        lowerText.indexOf('verificação de segurança') !== -1 ||
        lowerText.indexOf('verificacao de seguranca') !== -1;

      if (hasCaptchaEl || hasCaptchaText) {
        blockedSince = null;
        if (!notifiedCaptcha) {
          notifiedCaptcha = true;
          post({ type: "NEEDS_INTERACTION", reason: "captcha" });
        }
        return;
      }

      if (
        lowerText.indexOf('nota fiscal não encontrada') !== -1 ||
        lowerText.indexOf('nfce não encontrada') !== -1 ||
        lowerText.indexOf('chave de acesso inválida') !== -1 ||
        lowerText.indexOf('documento não encontrado') !== -1
      ) {
        clearInterval(interval);
        post({ type: "NOT_FOUND" });
        return;
      }

      var isBlocked =
        lowerText.indexOf('the requested url was rejected') !== -1 ||
        lowerText.indexOf('request rejected') !== -1 ||
        lowerText.indexOf('acesso negado') !== -1 ||
        lowerText.indexOf('requisição negada') !== -1 ||
        lowerText.indexOf('requisicao negada') !== -1 ||
        lowerText.indexOf('access denied') !== -1 ||
        lowerText.indexOf('sorry, you have been blocked') !== -1 ||
        lowerText.indexOf('consulta bloqueada') !== -1;

      if (isBlocked) {
        if (blockedSince === null) {
          blockedSince = Date.now();
        } else if (Date.now() - blockedSince >= 2500) {
          clearInterval(interval);
          post({ type: "BLOCKED" });
        }
      } else {
        blockedSince = null;
      }
    } catch (e) {}
  }, 500);
})();
true;
`;

const MANUAL_CAPTURE_SCRIPT = `
(function() {
  try {
    var html = document.documentElement ? document.documentElement.outerHTML : "";
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: "MANUAL_CAPTURE", html: html }));
    }
  } catch (e) {}
})();
true;
`;

interface WatcherMessage {
  type?: string;
  html?: string;
  reason?: string;
}

export function SefazWebViewModal({
  session,
  onComplete,
}: {
  session: SefazWebViewSession | null;
  onComplete: (result: SefazWebViewResult) => void;
}) {
  const webViewRef = useRef<WebView<unknown> | null>(null);
  const settledRef = useRef(false);
  const wasPromotedRef = useRef(false);
  const promoteReasonRef = useRef<"captcha" | "slow" | null>(null);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const [mode, setMode] = useState<"hidden" | "visible">("hidden");
  const [statusReason, setStatusReason] = useState<"loading" | "captcha" | "slow">(
    "loading"
  );

  const buildMeta = useCallback(
    (overrides?: Partial<SefazWebViewTelemetryMeta>): SefazWebViewTelemetryMeta => ({
      wasPromoted: wasPromotedRef.current,
      promoteReason: promoteReasonRef.current,
      captureMethod: null,
      ...overrides,
    }),
    []
  );

  const finish = useCallback((result: SefazWebViewResult) => {
    if (settledRef.current) return;
    settledRef.current = true;
    onCompleteRef.current(result);
  }, []);

  useEffect(() => {
    if (!session) return;

    let cancelled = false;
    settledRef.current = false;
    wasPromotedRef.current = Boolean(session.initialVisible);
    promoteReasonRef.current = session.initialReason ?? null;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setMode(session.initialVisible ? "visible" : "hidden");
      setStatusReason(session.initialReason ?? "loading");
    });

    const promoteTimer = session.initialVisible
      ? null
      : setTimeout(() => {
          if (cancelled || settledRef.current) return;
          wasPromotedRef.current = true;
          if (!promoteReasonRef.current) {
            promoteReasonRef.current = "slow";
          }
          setMode("visible");
          setStatusReason((prev) => (prev === "captcha" ? "captcha" : "slow"));
        }, HIDDEN_PROMOTE_TIMEOUT_MS);

    const hardTimer = setTimeout(() => {
      finish({
        kind: "network_error",
        message: "Tempo limite excedido ao aguardar o portal da SEFAZ.",
        meta: buildMeta({ nativeErrorDesc: "hard_timeout" }),
      });
    }, HARD_TIMEOUT_MS);

    return () => {
      cancelled = true;
      if (promoteTimer) clearTimeout(promoteTimer);
      clearTimeout(hardTimer);
    };
  }, [session, finish, buildMeta]);

  if (!session) return null;

  const safeUrl = normalizeSefazUrl(session.url);
  const isVisible = mode === "visible";

  const handleMessage = (event: WebViewMessageEvent) => {
    let parsed: WatcherMessage | null = null;
    try {
      parsed = JSON.parse(event.nativeEvent.data) as WatcherMessage;
    } catch {
      return;
    }
    if (!parsed?.type) return;

    if (parsed.type === "RECEIPT_READY" || parsed.type === "MANUAL_CAPTURE") {
      if (parsed.html && parsed.html.trim().length > 0) {
        finish({
          kind: "html",
          html: parsed.html,
          meta: buildMeta({
            captureMethod: parsed.type === "MANUAL_CAPTURE" ? "manual" : "auto",
          }),
        });
      }
      return;
    }

    if (parsed.type === "NEEDS_INTERACTION") {
      wasPromotedRef.current = true;
      promoteReasonRef.current = "captcha";
      setStatusReason("captcha");
      setMode("visible");
      return;
    }

    if (parsed.type === "NOT_FOUND") {
      finish({
        kind: "not_found",
        message: "A SEFAZ informou que esta nota fiscal não foi encontrada.",
        meta: buildMeta(),
      });
      return;
    }

    if (parsed.type === "BLOCKED") {
      finish({
        kind: "blocked",
        message: "A consulta foi bloqueada pelo portal da SEFAZ.",
        meta: buildMeta(),
      });
    }
  };

  return (
    <View
      style={isVisible ? styles.visibleOverlay : styles.hiddenContainer}
      pointerEvents={isVisible ? "auto" : "none"}
    >
      <View style={isVisible ? styles.headerWrapper : styles.headerHidden}>
        <SafeAreaView edges={["top"]} style={styles.headerSafeArea}>
          <View style={styles.headerContent}>
            <View style={styles.headerTextCol}>
              <Text style={styles.headerTitle}>Consulta SEFAZ</Text>
              <Text style={styles.headerSubtitle}>
                {statusReason === "captcha"
                  ? "Conclua a verificação na página oficial para importar a nota"
                  : "Aguardando a nota carregar. Se ela já apareceu abaixo, toque em Capturar."}
              </Text>
            </View>
            <View style={styles.headerActions}>
              <Pressable
                onPress={() =>
                  webViewRef.current?.injectJavaScript(MANUAL_CAPTURE_SCRIPT)
                }
                style={styles.captureBtn}
              >
                <Text style={styles.captureBtnText}>Capturar</Text>
              </Pressable>
              <Pressable
                onPress={() => finish({ kind: "cancelled", meta: buildMeta() })}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancelar</Text>
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>

      <WebView<unknown>
        key={session.id}
        ref={webViewRef}
        source={{ uri: safeUrl }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        incognito
        cacheEnabled={false}
        cacheMode="LOAD_NO_CACHE"
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        originWhitelist={["https://*", "http://*"]}
        injectedJavaScript={DOM_WATCHER_SCRIPT}
        onLoadEnd={() => {
          webViewRef.current?.injectJavaScript(DOM_WATCHER_SCRIPT);
        }}
        onMessage={handleMessage}
        onError={(syntheticEvent) => {
          const { code, description } = syntheticEvent.nativeEvent;
          finish({
            kind: "network_error",
            message: "Não foi possível carregar o portal da SEFAZ no aparelho.",
            meta: buildMeta({
              nativeErrorCode: code,
              nativeErrorDesc: description,
            }),
          });
        }}
        onHttpError={(syntheticEvent) => {
          const statusCode = syntheticEvent.nativeEvent.statusCode;
          if (statusCode === 404) {
            finish({
              kind: "not_found",
              message: "Nota fiscal não encontrada no portal da SEFAZ.",
              meta: buildMeta({ statusCode }),
            });
          } else if (statusCode === 403 || statusCode === 429) {
            finish({
              kind: "blocked",
              message: `O portal da SEFAZ retornou bloqueio (HTTP ${statusCode}).`,
              meta: buildMeta({ statusCode }),
            });
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hiddenContainer: {
    position: "absolute",
    top: 0,
    left: -10000,
    width: 390,
    height: 640,
    opacity: 0.01,
  },
  visibleOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: tokens.colors.bg.canvas,
    zIndex: 9999,
    elevation: 9999,
  },
  headerHidden: {
    height: 0,
    overflow: "hidden",
  },
  headerWrapper: {
    backgroundColor: tokens.colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: tokens.colors.border.subtle,
  },
  headerSafeArea: {
    backgroundColor: tokens.colors.bg.surface,
  },
  headerContent: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: tokens.colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 11.5,
    color: tokens.colors.text.secondary,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  captureBtn: {
    backgroundColor: tokens.colors.brand.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  captureBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  cancelBtn: {
    backgroundColor: tokens.colors.bg.canvas,
    borderColor: tokens.colors.border.subtle,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  cancelBtnText: {
    color: tokens.colors.text.primary,
    fontSize: 12,
    fontWeight: "600",
  },
  webview: {
    flex: 1,
  },
});
