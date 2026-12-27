import { classifySefazHtml, normalizeSefazUrl } from "@notacerta/shared";

export type SefazDirectFetchResult =
  | { kind: "html"; html: string; durationMs: number; statusCode: number }
  | { kind: "not_found"; message: string; durationMs: number; statusCode: number }
  | {
      kind: "fallback_webview";
      reason: "captcha" | "blocked" | "incomplete" | "http_error" | "network_error";
      promoteImmediately: boolean;
      durationMs: number;
      statusCode?: number;
      errorMessage?: string;
    }
  | { kind: "timeout"; message: string; durationMs: number };

export async function fetchSefazHtmlDirect(
  rawUrl: string,
  options?: { timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<SefazDirectFetchResult> {
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(normalizeSefazUrl(rawUrl), {
      method: "GET",
      redirect: "follow",
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
    });

    const durationMs = Date.now() - startedAt;

    if (res.status === 404) {
      return {
        kind: "not_found",
        message: "Nota fiscal não encontrada no portal da SEFAZ.",
        durationMs,
        statusCode: 404,
      };
    }

    if (res.status === 403 || res.status === 429) {
      return {
        kind: "fallback_webview",
        reason: "blocked",
        promoteImmediately: false,
        durationMs,
        statusCode: res.status,
      };
    }

    if (!res.ok) {
      return {
        kind: "fallback_webview",
        reason: "http_error",
        promoteImmediately: false,
        durationMs,
        statusCode: res.status,
      };
    }

    const html = await res.text();
    const classification = classifySefazHtml(html);

    switch (classification) {
      case "receipt":
        return { kind: "html", html, durationMs, statusCode: res.status };
      case "not_found":
        return {
          kind: "not_found",
          message: "A SEFAZ informou que esta nota fiscal não foi encontrada.",
          durationMs,
          statusCode: res.status,
        };
      case "captcha":
        return {
          kind: "fallback_webview",
          reason: "captcha",
          promoteImmediately: true,
          durationMs,
          statusCode: res.status,
        };
      case "blocked":
        return {
          kind: "fallback_webview",
          reason: "blocked",
          promoteImmediately: false,
          durationMs,
          statusCode: res.status,
        };
      case "incomplete":
        return {
          kind: "fallback_webview",
          reason: "incomplete",
          promoteImmediately: false,
          durationMs,
          statusCode: res.status,
        };
    }
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    if (
      controller.signal.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return {
        kind: "timeout",
        message: "Tempo limite excedido ao consultar o portal da SEFAZ.",
        durationMs,
      };
    }
    return {
      kind: "fallback_webview",
      reason: "network_error",
      promoteImmediately: false,
      durationMs,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
