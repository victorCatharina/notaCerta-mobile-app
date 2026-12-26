import React from "react";
import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import * as Sentry from "@sentry/react-native";
import { Platform } from "react-native";
import { scrubSensitiveText } from "@notacerta/shared";

let sentryInitialized = false;

const STRIPPED_KEYS = new Set([
  "clienthtml",
  "qrpayload",
  "email",
  "password",
  "authorization",
  "cookie",
]);

function getRuntimeTag(): string {
  if (Platform.OS === "web") return "web";
  return isRunningInExpoGo() ? "expo-go" : "native-build";
}

function scrubUnknown(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (typeof value === "string") {
    return scrubSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubUnknown(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (STRIPPED_KEYS.has(k.toLowerCase())) {
        continue;
      }
      out[k] = scrubUnknown(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function isSentryEnabled(): boolean {
  return sentryInitialized;
}

export function initSentry(): boolean {
  if (sentryInitialized) return true;

  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();
  if (!dsn) {
    return false;
  }

  const inExpoGo = Platform.OS !== "web" && isRunningInExpoGo();
  const isNativeCapable = Platform.OS !== "web" && !inExpoGo;
  const appVersion = Constants.expoConfig?.version ?? "2.0.0";

  Sentry.init({
    dsn,
    environment: __DEV__ ? "development" : "production",
    release: `notacerta@${appVersion}`,
    sendDefaultPii: false,
    enableNative: isNativeCapable,
    enableNativeFramesTracking: isNativeCapable,
    tracesSampleRate: __DEV__ ? 1.0 : 0.2,
    integrations:
      Platform.OS === "web"
        ? []
        : [
            Sentry.expoRouterIntegration({
              enableTimeToInitialDisplay: !inExpoGo,
            }),
          ],
    initialScope: {
      tags: {
        runtime: getRuntimeTag(),
        platform: Platform.OS,
      },
    },
    beforeSend(event) {
      if (event.message) {
        event.message = scrubSensitiveText(event.message);
      }
      if (event.request?.url) {
        event.request.url = scrubSensitiveText(event.request.url);
      }
      if (event.exception?.values) {
        for (const ex of event.exception.values) {
          if (ex.value) {
            ex.value = scrubSensitiveText(ex.value);
          }
        }
      }
      if (event.extra) {
        event.extra = scrubUnknown(event.extra) as Record<string, unknown>;
      }
      if (event.user) {
        event.user = event.user.id ? { id: event.user.id } : undefined;
      }
      return event;
    },
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.message) {
        breadcrumb.message = scrubSensitiveText(breadcrumb.message);
      }
      if (breadcrumb.data) {
        breadcrumb.data = scrubUnknown(breadcrumb.data) as Record<
          string,
          unknown
        >;
      }
      return breadcrumb;
    },
  });

  sentryInitialized = true;
  return true;
}

export function wrapWithSentry<P extends Record<string, unknown>>(
  Component: React.ComponentType<P>
): React.ComponentType<P> {
  if (!sentryInitialized) {
    return Component;
  }
  return Sentry.wrap(Component);
}
