import { ILogger, ISefazFetcher } from "../domain/ports.ts";
import { validateSefazHtml } from "../domain/sefazHtmlGuard.ts";
import { NfceDomainError } from "../domain/types.ts";
import { NOOP_LOGGER, sanitizeUrl } from "../infrastructure/logger.ts";

export class SefazHttpFetcher implements ISefazFetcher {
  constructor(
    private readonly maxAttempts = 3,
    private readonly logger: ILogger = NOOP_LOGGER,
    private readonly timeoutMs = 15_000
  ) {}

  async fetchHtml(rawUrl: string): Promise<string> {
    // SEFAZ-SP requires pipes encoded as %7C
    const safeUrl = rawUrl.trim().replace(/\|/g, "%7C");
    const sanitizedTarget = sanitizeUrl(safeUrl);
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const res = await fetch(safeUrl, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
          },
        });

        if (res.status === 404) {
          this.logger.warn("sefaz_fetch_not_found", {
            attempt,
            host: sanitizedTarget,
            httpStatus: 404,
          });
          throw new NfceDomainError(
            "SEFAZ_NOT_FOUND",
            404,
            "Nota fiscal não encontrada no portal da SEFAZ."
          );
        }

        if (!res.ok) {
          this.logger.warn("sefaz_fetch_http_error", {
            attempt,
            maxAttempts: this.maxAttempts,
            host: sanitizedTarget,
            httpStatus: res.status,
          });
          throw new Error(`SEFAZ HTTP ${res.status}`);
        }

        const html = await res.text();
        validateSefazHtml(html);

        return html;
      } catch (err) {
        if (err instanceof NfceDomainError) {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        const backoffMs =
          attempt < this.maxAttempts ? 800 * Math.pow(2, attempt - 1) : 0;
        this.logger.warn("sefaz_fetch_retry", {
          attempt,
          maxAttempts: this.maxAttempts,
          backoffMs,
          host: sanitizedTarget,
          reason: lastError.message,
        });
        if (attempt < this.maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }

    throw new NfceDomainError(
      "SEFAZ_UNAVAILABLE",
      502,
      `Falha ao consultar a SEFAZ após ${this.maxAttempts} tentativas: ${lastError?.message ?? "erro desconhecido"}`
    );
  }
}
