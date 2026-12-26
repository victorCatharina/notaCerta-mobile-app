import AsyncStorage from "@react-native-async-storage/async-storage";
import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import { AppState, AppStateStatus, Platform } from "react-native";
import {
  scrubSensitiveText,
  TelemetryEventPayload,
} from "@notacerta/shared";
import { supabase } from "../supabase/client";

const STORAGE_KEY = "@notacerta/telemetry_queue_v1";
const MAX_QUEUE_SIZE = 50;
const FLUSH_DEBOUNCE_MS = 5000;

interface StoredTelemetryEvent extends TelemetryEventPayload {
  occurredAt: string;
}

const isSSR = Platform.OS === "web" && typeof window === "undefined";

function getRuntimeTag(): string {
  if (Platform.OS === "web") return "web";
  return isRunningInExpoGo() ? "expo-go" : "native-build";
}

function sanitizeMetadata(
  input?: Record<string, unknown>
): Record<string, unknown> {
  if (!input) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const lower = key.toLowerCase();
    if (
      lower === "clienthtml" ||
      lower === "qrpayload" ||
      lower === "email" ||
      lower === "password" ||
      lower === "authorization"
    ) {
      continue;
    }
    if (typeof value === "string") {
      clean[key] = scrubSensitiveText(value).slice(0, 500);
    } else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value.slice(0, 20).map((item) =>
        typeof item === "string" ? scrubSensitiveText(item).slice(0, 200) : item
      );
    } else if (typeof value === "object") {
      clean[key] = sanitizeMetadata(value as Record<string, unknown>);
    }
  }
  return clean;
}

/**
 * Buffers client telemetry events (cap 50) in memory + AsyncStorage and flushes
 * batches to `public.client_telemetry_events` for authenticated users only.
 * Never throws to callers.
 */
export class SupabaseTelemetryAdapter {
  private queue: StoredTelemetryEvent[] = [];
  private currentUserId: string | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private isFlushing = false;
  private hydrated = false;
  private appStateSubscription: { remove: () => void } | null = null;

  constructor() {
    if (!isSSR) {
      void this.hydrate();
      this.appStateSubscription = AppState.addEventListener(
        "change",
        (nextState: AppStateStatus) => {
          if (nextState === "active" && this.currentUserId) {
            void this.flush();
          }
        }
      );
    }
  }

  private async hydrate(): Promise<void> {
    if (this.hydrated || isSSR) return;
    this.hydrated = true;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as StoredTelemetryEvent[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        this.queue = [...parsed, ...this.queue].slice(-MAX_QUEUE_SIZE);
      }
    } catch (err) {
      if (__DEV__) {
        console.warn("[telemetry] failed to hydrate queue:", err);
      }
    }
  }

  private async persist(): Promise<void> {
    if (isSSR) return;
    try {
      if (this.queue.length === 0) {
        await AsyncStorage.removeItem(STORAGE_KEY);
      } else {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(this.queue));
      }
    } catch (err) {
      if (__DEV__) {
        console.warn("[telemetry] failed to persist queue:", err);
      }
    }
  }

  setUserId(userId: string | null): void {
    const prev = this.currentUserId;
    this.currentUserId = userId;
    if (userId && userId !== prev && this.queue.length > 0) {
      void this.flush();
    }
  }

  enqueue(event: TelemetryEventPayload): void {
    const stored: StoredTelemetryEvent = {
      ...event,
      message: event.message
        ? scrubSensitiveText(event.message).slice(0, 1000)
        : undefined,
      metadata: sanitizeMetadata(event.metadata),
      occurredAt: event.occurredAt ?? new Date().toISOString(),
    };

    this.queue.push(stored);
    if (this.queue.length > MAX_QUEUE_SIZE) {
      this.queue = this.queue.slice(-MAX_QUEUE_SIZE);
    }
    void this.persist();

    if (!this.currentUserId) return;

    if (event.severity === "error" || event.severity === "fatal") {
      void this.flush();
      return;
    }

    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, FLUSH_DEBOUNCE_MS);
    }
  }

  async flush(): Promise<void> {
    if (isSSR || this.isFlushing || !this.currentUserId) return;
    if (!this.hydrated) await this.hydrate();
    if (this.queue.length === 0) return;

    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    this.isFlushing = true;
    const batch = this.queue.slice(0, MAX_QUEUE_SIZE);
    const userId = this.currentUserId;
    const appVersion = Constants.expoConfig?.version ?? "2.0.0";
    const runtime = getRuntimeTag();

    try {
      const rows = batch.map((ev) => ({
        user_id: userId,
        event_name: ev.eventName,
        severity: ev.severity,
        area: ev.area,
        request_id: ev.requestId ?? null,
        error_code: ev.errorCode ?? null,
        message: ev.message ?? null,
        platform: Platform.OS,
        app_version: appVersion,
        runtime,
        metadata: ev.metadata ?? {},
        occurred_at: ev.occurredAt,
      }));

      const { error } = await supabase
        .from("client_telemetry_events")
        .insert(rows);

      if (error) {
        if (__DEV__) {
          console.warn("[telemetry] supabase flush failed:", error.message);
        }
        return;
      }

      this.queue = this.queue.slice(batch.length);
      await this.persist();
    } catch (err) {
      if (__DEV__) {
        console.warn("[telemetry] supabase flush exception:", err);
      }
    } finally {
      this.isFlushing = false;
    }
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.appStateSubscription?.remove();
    this.appStateSubscription = null;
  }
}
