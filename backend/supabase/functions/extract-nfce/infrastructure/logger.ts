import { ILogger } from "../domain/ports.ts";

/**
 * Masks a 44-digit NFC-e access key (e.g. "35***9847") for safe structured logging.
 */
export function maskKey(key: string | null | undefined): string {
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
 * Strips query parameters (such as `?p=...`) from SEFAZ URLs before logging.
 */
export function sanitizeUrl(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return "invalid-url";
  try {
    const parsed = new URL(trimmed.replace(/\|/g, "%7C"));
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "invalid-url";
  }
}

function scrubValue(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[JWT_REDACTED]")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL_REDACTED]")
      .replace(/([?&](?:p|chNFe)=)[^&\s]+/gi, "$1[REDACTED]")
      .replace(/\b(\d{2})\d{38}(\d{4})\b/g, "$1***$2");
  }
  if (Array.isArray(value)) {
    return value.map(scrubValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (lower === "clienthtml" || lower === "qrpayload" || lower === "authorization") {
        continue;
      }
      if (lower === "accesskey" || lower === "access_key") {
        out[k] = typeof v === "string" ? maskKey(v) : "unknown";
        continue;
      }
      out[k] = scrubValue(v);
    }
    return out;
  }
  return value;
}

export const NOOP_LOGGER: ILogger = {
  info() {},
  warn() {},
  error() {},
};

export class JsonLogger implements ILogger {
  constructor(private readonly requestId: string) {}

  private write(
    level: "info" | "warn" | "error",
    event: string,
    data?: Record<string, unknown>
  ): void {
    const record = {
      ts: new Date().toISOString(),
      level,
      service: "extract-nfce",
      requestId: this.requestId,
      event,
      ...(data ? (scrubValue(data) as Record<string, unknown>) : {}),
    };
    const line = JSON.stringify(record);
    if (level === "error") {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  info(event: string, data?: Record<string, unknown>): void {
    this.write("info", event, data);
  }

  warn(event: string, data?: Record<string, unknown>): void {
    this.write("warn", event, data);
  }

  error(event: string, data?: Record<string, unknown>): void {
    this.write("error", event, data);
  }
}
