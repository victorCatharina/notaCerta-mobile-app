export type SefazHtmlClassification =
  | "receipt"
  | "captcha"
  | "not_found"
  | "blocked"
  | "incomplete";

const CAPTCHA_HTML_SIGNATURES = [
  "g-recaptcha",
  "recaptcha",
  "h-captcha",
  "hcaptcha",
  "cf-turnstile",
];

const CAPTCHA_TEXT_SIGNATURES = [
  "digite os caracteres",
  "não sou um robô",
  "nao sou um robo",
  "verificação de segurança",
  "verificacao de seguranca",
];

const NOT_FOUND_TEXT_SIGNATURES = [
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

export function normalizeSefazUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\|/g, "%7C");
}

export function classifySefazHtml(html: string): SefazHtmlClassification {
  if (!html || html.trim().length < 80) {
    return "incomplete";
  }

  const plainText = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const lowerHtml = html.toLowerCase();
  const lowerText = plainText.toLowerCase();

  if (
    CAPTCHA_HTML_SIGNATURES.some((sig) => lowerHtml.includes(sig)) ||
    CAPTCHA_TEXT_SIGNATURES.some((sig) => lowerText.includes(sig))
  ) {
    return "captcha";
  }

  if (NOT_FOUND_TEXT_SIGNATURES.some((sig) => lowerText.includes(sig))) {
    return "not_found";
  }

  const hasTabResult =
    /id=["']tabresult["']/i.test(html) && /<tr[\s>]/i.test(html);
  const hasTxtTit =
    /class=["'][^"']*\btxttit\b[^"']*["']/i.test(html) &&
    (/class=["'][^"']*\bvalor\b[^"']*["']/i.test(html) ||
      /class=["'][^"']*\brvlunit\b[^"']*["']/i.test(html));
  const hasAltTable =
    (/id=["']mytable["']/i.test(html) ||
      /class=["'][^"']*\b(table|table-produtos)\b[^"']*["']/i.test(html)) &&
    /<tr[\s>]/i.test(html) &&
    /valor\s*(a\s*pagar|total)/i.test(plainText) &&
    /cnpj/i.test(plainText);
  const hasGenericReceipt =
    plainText.length > 300 &&
    /cnpj/i.test(plainText) &&
    /(valor\s*a\s*pagar|valor\s*total|qtd\.?\s*total\s*de\s*itens)/i.test(
      plainText
    ) &&
    /(\d{4}\s*){11}/.test(plainText);

  if (hasTabResult || hasTxtTit || hasAltTable || hasGenericReceipt) {
    return "receipt";
  }

  if (
    BLOCKED_SIGNATURES.some(
      (sig) => lowerText.includes(sig) || lowerHtml.includes(sig)
    )
  ) {
    return "blocked";
  }

  return "incomplete";
}
