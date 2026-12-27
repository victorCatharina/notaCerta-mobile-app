export type PendingSyncEntityType =
  | "receipt"
  | "shopping_item"
  | "delete_receipt"
  | "community_ingest"
  | "preferences";

export interface PendingCloudSyncItem {
  id: string;
  entityType: PendingSyncEntityType;
  entityId: string;
  payloadJson: string;
  retryCount: number;
  lastError: string | null;
  updatedAt: string;
}

export interface ISyncQueueRepository {
  init(): Promise<void>;
  getAll(): Promise<PendingCloudSyncItem[]>;
  upsert(item: PendingCloudSyncItem): Promise<void>;
  markFailed(id: string, lastError: string): Promise<void>;
  remove(id: string): Promise<void>;
}
