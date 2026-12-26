import {
  ClientTelemetryEventName,
  TelemetryEventPayload,
  TelemetrySeverity,
} from "@notacerta/shared";

export interface TelemetryErrorContext {
  area: string;
  severity?: TelemetrySeverity;
  requestId?: string;
  errorCode?: string;
  eventName?: ClientTelemetryEventName;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
  trackInBackend?: boolean;
}

export interface ITelemetryService {
  captureException(error: unknown, context?: TelemetryErrorContext): void;
  captureMessage(
    message: string,
    level?: TelemetrySeverity,
    context?: Record<string, unknown>
  ): void;
  addBreadcrumb(
    category: string,
    message: string,
    data?: Record<string, unknown>,
    level?: TelemetrySeverity
  ): void;
  trackEvent(event: TelemetryEventPayload): void;
  setUser(user: { id: string } | null): void;
  flush(): Promise<void>;
}
