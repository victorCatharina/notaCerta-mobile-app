import {
  CommunityStoreRecord,
  ConsolidatedObservation,
  GeocodedCoordinates,
  ObservationInsertRecord,
  StoreAddressDTO,
  UnitType,
} from "./types.ts";

export interface ILogger {
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export interface IGeocoder {
  geocode(address: StoreAddressDTO): Promise<GeocodedCoordinates | null>;
}

export interface UpsertCommunityStoreInput {
  cnpj: string;
  legalName: string;
  displayName: string;
  address?: StoreAddressDTO | null;
}

export interface MedianLookupParams {
  storeId: number;
  city: string | null;
  uf: string | null;
  canonicalProductId: number;
  productVariantId: number | null;
  unit: UnitType;
  referenceTimeIso: string;
}

export interface ResolvedCatalogIds {
  canonicalProductId: number;
  productVariantId: number | null;
}

export interface SaveObservationsParams {
  receiptHash: string;
  communityStoreId: number;
  contributorUserId: string;
  observations: ObservationInsertRecord[];
}

export interface ICommunityIngestionRepository {
  getUserSharePreference(userId: string): Promise<boolean>;
  hasReceiptHash(receiptHash: string): Promise<boolean>;
  upsertCommunityStore(
    input: UpsertCommunityStoreInput
  ): Promise<CommunityStoreRecord>;
  updateStoreGeocode(
    storeId: number,
    coords: GeocodedCoordinates | null,
    status: "ok" | "failed"
  ): Promise<void>;
  ensureCatalogProducts(
    items: ConsolidatedObservation[]
  ): Promise<Map<string, ResolvedCatalogIds>>;
  getMedianPrice30d(params: MedianLookupParams): Promise<number | null>;
  saveObservationsAtomically(params: SaveObservationsParams): Promise<number>;
}
