import { ExtractNfceResponse } from "@notacerta/shared";

export interface INfceExtractorGateway {
  checkCache?(
    qrPayload: string,
    requestId?: string
  ): Promise<ExtractNfceResponse | null>;
  extract(
    qrPayload: string,
    forceRefresh?: boolean,
    clientHtml?: string,
    requestId?: string
  ): Promise<ExtractNfceResponse>;
}
