import * as Sentry from "@sentry/react-native";
import {
  scrubSensitiveText,
  TelemetryEventPayload,
  TelemetrySeverity,
} from "@notacerta/shared";
import {
  ITelemetryService,
  TelemetryErrorContext,
} from "../../domain/ports/ITelemetryService";
import { isSentryEnabled } from "./sentryConfig";
import { SupabaseTelemetryAdapter } from "./supabaseTelemetryAdapter";

function toSentryLevel(severity: TelemetrySeverity): Sentry.SeverityLevel {
  switch (severity) {
    case "debug":
      return "debug";
    case "info":
      return "info";
    case "warn":
      return "warning";
    case "fatal":
      return "fatal";
    default:
      return "error";
  }
}

export class CompositeTelemetryService implements ITelemetryService {
  private readonly supabaseAdapter = new SupabaseTelemetryAdapter();

  captureException(error: unknown, context?: TelemetryErrorContext): void {
    const severity = context?.severity ?? "error";
    const errObj =
      error instanceof Error ? error : new Error(String(error ?? "Unknown error"));
    const safeMessage = scrubSensitiveText(errObj.message);

    if (__DEV__) {
      console.error(
        `[telemetry:${context?.area ?? "app"}]`,
        safeMessage,
        context?.requestId ? `(requestId=${context.requestId})` : ""
      );
    }

    if (isSentryEnabled()) {
      Sentry.withScope((scope) => {
        scope.setLevel(toSentryLevel(severity));
        if (context?.area) scope.setTag("area", context.area);
        if (context?.errorCode) scope.setTag("error_code", context.errorCode);
        if (context?.requestId) scope.setTag("request_id", context.requestId);
        if (context?.tags) {
          for (const [k, v] of Object.entries(context.tags)) {
            scope.setTag(k, scrubSensitiveText(v));
          }
        }
        if (context?.extra) {
          scope.setExtras(context.extra);
        }
        Sentry.captureException(errObj);
      });
    }

    if (context?.trackInBackend !== false && context?.eventName) {
      this.supabaseAdapter.enqueue({
        eventName: context.eventName,
        severity,
        area: context.area,
        requestId: context.requestId,
        errorCode: context.errorCode,
        message: safeMessage,
        metadata: context.extra,
      });
    }
  }

  captureMessage(
    message: string,
    level: TelemetrySeverity = "info",
    context?: Record<string, unknown>
  ): void {
    const safeMessage = scrubSensitiveText(message);
    if (__DEV__) {
      console.log(`[telemetry:${level}]`, safeMessage, context ?? "");
    }
    if (isSentryEnabled()) {
      Sentry.withScope((scope) => {
        scope.setLevel(toSentryLevel(level));
        if (context) {
          scope.setExtras(context);
        }
        Sentry.captureMessage(safeMessage);
      });
    }
  }

  addBreadcrumb(
    category: string,
    message: string,
    data?: Record<string, unknown>,
    level: TelemetrySeverity = "info"
  ): void {
    if (!isSentryEnabled()) return;
    Sentry.addBreadcrumb({
      category,
      message: scrubSensitiveText(message),
      data,
      level: toSentryLevel(level),
    });
  }

  trackEvent(event: TelemetryEventPayload): void {
    if (__DEV__) {
      console.log(
        `[telemetry:event:${event.eventName}]`,
        event.severity,
        event.area,
        event.requestId ?? "",
        event.metadata ?? {}
      );
    }
    this.supabaseAdapter.enqueue(event);
  }

  setUser(user: { id: string } | null): void {
    this.supabaseAdapter.setUserId(user?.id ?? null);
    if (isSentryEnabled()) {
      Sentry.setUser(user ? { id: user.id } : null);
    }
  }

  async flush(): Promise<void> {
    const tasks: Promise<unknown>[] = [this.supabaseAdapter.flush()];
    if (isSentryEnabled()) {
      tasks.push(Sentry.flush().catch(() => {}));
    }
    await Promise.allSettled(tasks);
  }
}

export const telemetry: ITelemetryService = new CompositeTelemetryService();
