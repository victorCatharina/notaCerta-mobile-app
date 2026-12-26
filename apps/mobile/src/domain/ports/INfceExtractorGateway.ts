import { ExtractNfceResponse } from "@notacerta/shared";

export interface INfceExtractorGateway {
  checkCache?(qrPayload: string): Promise<ExtractNfceResponse | null>;
  extract(
    qrPayload: string,
    forceRefresh?: boolean,
    clientHtml?: string
  ): Promise<ExtractNfceResponse>;
}
