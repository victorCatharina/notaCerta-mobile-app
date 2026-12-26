import { PendingExtraction } from "@notacerta/shared";

export interface IOfflineQueueRepository {
  init(): Promise<void>;
  getAll(): Promise<PendingExtraction[]>;
  enqueue(entry: PendingExtraction): Promise<void>;
  updateStatus(
    id: string,
    status: PendingExtraction["status"],
    lastError: string | null
  ): Promise<void>;
  remove(id: string): Promise<void>;
}
