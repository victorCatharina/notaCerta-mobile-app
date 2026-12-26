import { NfceDomainError } from "./types.ts";

export const MAX_CLIENT_HTML_LENGTH = 600_000;

const CAPTCHA_SIGNATURES = [
  "g-recaptcha",
  "recaptcha",
  "h-captcha",
  "hcaptcha",
  "digite os caracteres",
  "cf-turnstile",
];

const NOT_FOUND_SIGNATURES = [
  "nota fiscal não encontrada",
  "nfce não encontrada",
  "chave de acesso inválida",
  "documento não encontrado",
];

const BLOCKED_SIGNATURES = [
  "the requested url was rejected",
  "request rejected",
  "acesso negado",
  "requisição negada",
  "requisicao negada",
  "access denied",
  "bloqueado por segurança",
  "bloqueado por seguranca",
  "attention required! | cloudflare",
  "sorry, you have been blocked",
  "consulta bloqueada",
];

/**
 * Validates raw HTML returned by SEFAZ (either from server fetch or client WebView)
 * so CAPTCHAs, not-found pages, and HTTP 200 WAF soft-blocks fail fast before AI fallback.
 */
export function validateSefazHtml(html: string): void {
  if (!html || html.trim().length < 80) {
    throw new NfceDomainError(
      "SEFAZ_UNAVAILABLE",
      502,
      "A página retornada pela SEFAZ está vazia."
    );
  }

  const lower = html.toLowerCase();

  if (CAPTCHA_SIGNATURES.some((sig) => lower.includes(sig))) {
    throw new NfceDomainError(
      "SEFAZ_CAPTCHA_REQUIRED",
      422,
      "A SEFAZ solicitou verificação CAPTCHA para esta nota fiscal."
    );
  }

  if (NOT_FOUND_SIGNATURES.some((sig) => lower.includes(sig))) {
    throw new NfceDomainError(
      "SEFAZ_NOT_FOUND",
      404,
      "A SEFAZ informou que esta nota fiscal não foi encontrada."
    );
  }

  const hasReceiptMarkers =
    lower.includes('id="tabresult"') ||
    lower.includes("id='tabresult'") ||
    lower.includes('class="txttit"') ||
    lower.includes("class='txttit'");

  if (!hasReceiptMarkers && BLOCKED_SIGNATURES.some((sig) => lower.includes(sig))) {
    throw new NfceDomainError(
      "SEFAZ_BLOCKED",
      422,
      "A consulta foi bloqueada pelo portal da SEFAZ."
    );
  }
}
