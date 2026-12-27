import { PendingExtraction } from "@notacerta/shared";

export interface IOfflineQueueRepository {
  init(): Promise<void>;
  getAll(): Promise<PendingExtraction[]>;
  findMatch(
    accessKey: string | null,
    qrPayload: string
  ): Promise<PendingExtraction | null>;
  enqueue(entry: PendingExtraction): Promise<void>;
  updateStatus(
    id: string,
    status: PendingExtraction["status"],
    lastError: string | null,
    capturedAt?: string
  ): Promise<void>;
  remove(id: string): Promise<void>;
  removeByMatch(
    accessKey: string | null,
    qrPayload?: string
  ): Promise<void>;
  clear(): Promise<void>;
}
