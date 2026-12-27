import { PendingExtraction } from "../domain/entities";

export function normalizeAccessKey(
  accessKey: string | null | undefined
): string | null {
  const trimmed = accessKey?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export function buildPendingExtractionId(
  accessKey: string | null | undefined,
  existingId?: string
): string {
  const normalizedKey = normalizeAccessKey(accessKey);
  if (normalizedKey) {
    return `pend-${normalizedKey}`;
  }
  return existingId ?? `pend-${Date.now()}`;
}

export function matchesPendingExtraction(
  item: Pick<PendingExtraction, "id" | "accessKey" | "qrPayload">,
  criteria: { id?: string; accessKey?: string | null; qrPayload?: string }
): boolean {
  if (criteria.id && item.id === criteria.id) {
    return true;
  }

  const itemKey = normalizeAccessKey(item.accessKey);
  const criteriaKey = normalizeAccessKey(criteria.accessKey);
  if (itemKey && criteriaKey && itemKey === criteriaKey) {
    return true;
  }

  const criteriaPayload = criteria.qrPayload?.trim() ?? "";
  if (criteriaPayload.length > 0 && item.qrPayload.trim() === criteriaPayload) {
    return true;
  }

  return false;
}

export function upsertPendingExtractionInList(
  queue: PendingExtraction[],
  entry: PendingExtraction
): PendingExtraction[] {
  const normalizedEntry: PendingExtraction = {
    ...entry,
    qrPayload: entry.qrPayload.trim(),
    accessKey: normalizeAccessKey(entry.accessKey),
  };

  const remaining = queue.filter(
    (item) =>
      !matchesPendingExtraction(item, {
        id: normalizedEntry.id,
        accessKey: normalizedEntry.accessKey,
        qrPayload: normalizedEntry.qrPayload,
      })
  );

  return [normalizedEntry, ...remaining].sort((a, b) =>
    b.capturedAt.localeCompare(a.capturedAt)
  );
}

export function deduplicatePendingExtractions(
  queue: PendingExtraction[]
): PendingExtraction[] {
  const oldestFirst = [...queue].sort((a, b) =>
    a.capturedAt.localeCompare(b.capturedAt)
  );

  return oldestFirst.reduce<PendingExtraction[]>(
    (acc, entry) => upsertPendingExtractionInList(acc, entry),
    []
  );
}

export function resolvePendingStatusFromErrorCode(
  errorCode: string
): PendingExtraction["status"] {
  if (
    errorCode === "NETWORK_ERROR" ||
    errorCode === "SEFAZ_UNAVAILABLE" ||
    errorCode === "CLIENT_CANCELLED"
  ) {
    return "pending";
  }
  if (errorCode === "SEFAZ_CAPTCHA_REQUIRED") {
    return "captcha_required";
  }
  return "failed";
}
