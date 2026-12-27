import {
  GeocodedCoordinates,
  IGeocoder,
  ILogger,
} from "../domain/ports.ts";
import { StoreAddressDTO } from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

export class NominatimGeocoder implements IGeocoder {
  constructor(
    private readonly baseUrl = "https://nominatim.openstreetmap.org",
    private readonly logger: ILogger = NOOP_LOGGER,
    private readonly timeoutMs = 4000
  ) {}

  async geocode(address: StoreAddressDTO): Promise<GeocodedCoordinates | null> {
    const parts = [
      address.street,
      address.neighborhood,
      address.city,
      address.uf,
      address.postalCode,
    ]
      .map((p) => (p ?? "").trim())
      .filter(Boolean);

    const queryText = parts.length >= 2 ? parts.join(", ") : address.raw.trim();
    if (!queryText) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `${this.baseUrl.replace(/\/$/, "")}/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(queryText)}`;
      const res = await fetch(url, {
        headers: {
          "User-Agent": "NotaCerta/3.0 (community-price-geocoder)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        this.logger.warn("geocoder_http_error", { status: res.status });
        return null;
      }

      const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
      const first = data?.[0];
      if (!first?.lat || !first?.lon) {
        this.logger.warn("geocoder_empty_result");
        return null;
      }

      const lat = Number(first.lat);
      const lng = Number(first.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return null;
      }

      return { lat, lng };
    } catch (err) {
      this.logger.warn("geocoder_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
