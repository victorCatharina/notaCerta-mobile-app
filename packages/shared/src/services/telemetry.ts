export type TelemetrySeverity = "debug" | "info" | "warn" | "error" | "fatal";

export type ClientTelemetryEventName =
  | "app_error_boundary"
  | "sqlite_init_failed"
  | "sqlite_error"
  | "auth_error"
  | "cloud_sync_failed"
  | "cloud_sync_recovered"
  | "nfce_extraction_started"
  | "nfce_extraction_completed"
  | "nfce_extraction_failed"
  | "nfce_extraction_queued"
  | "sefaz_direct_fetch_completed"
  | "sefaz_webview_completed"
  | "community_ingest_completed"
  | "manual_price_report_submitted"
  | "price_observation_voted"
  | "catalog_merge_suggested"
  | "receipt_deleted";

export interface TelemetryEventPayload {
  eventName: ClientTelemetryEventName;
  severity: TelemetrySeverity;
  area: string;
  requestId?: string;
  errorCode?: string;
  message?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}

/**
 * Masks a 44-digit NFC-e access key (e.g. "35***9847") to avoid leaking full fiscal keys in logs.
 */
export function maskAccessKey(key: string | null | undefined): string {
  const digits = (key ?? "").replace(/\D/g, "");
  if (digits.length === 44) {
    return `${digits.slice(0, 2)}***${digits.slice(-4)}`;
  }
  if (digits.length >= 6) {
    return `${digits.slice(0, 2)}***${digits.slice(-2)}`;
  }
  return "unknown";
}

/**
 * Strips query parameters (such as `?p=...` or `?chNFe=...`) from SEFAZ URLs.
 */
export function sanitizeSefazUrl(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return "invalid-url";
  try {
    const parsed = new URL(trimmed.replace(/\|/g, "%7C"));
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "invalid-url";
  }
}

/**
 * Redacts PII and secrets (JWTs, Bearer tokens, emails, 44-digit NFC-e keys, and SEFAZ query strings).
 */
export function scrubSensitiveText(input: string): string {
  if (!input) return input;
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[JWT_REDACTED]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL_REDACTED]")
    .replace(/([?&](?:p|chNFe)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\b(\d{2})\d{38}(\d{4})\b/g, "$1***$2");
}

/**
 * Generates a compact correlation ID safe across React Native, Web, and Deno.
 */
export function createRequestId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `nc_${ts}_${rand}`;
}
