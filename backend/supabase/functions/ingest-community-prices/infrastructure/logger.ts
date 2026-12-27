import { ILogger } from "../domain/ports.ts";

export const NOOP_LOGGER: ILogger = {
  info() {},
  warn() {},
  error() {},
};

export class JsonLogger implements ILogger {
  constructor(private readonly requestId: string) {}

  private emit(
    level: "info" | "warn" | "error",
    event: string,
    data?: Record<string, unknown>
  ): void {
    const payload = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      fn: "ingest-community-prices",
      requestId: this.requestId,
      event,
      ...(data ?? {}),
    });
    if (level === "error") {
      console.error(payload);
    } else if (level === "warn") {
      console.warn(payload);
    } else {
      console.log(payload);
    }
  }

  info(event: string, data?: Record<string, unknown>): void {
    this.emit("info", event, data);
  }

  warn(event: string, data?: Record<string, unknown>): void {
    this.emit("warn", event, data);
  }

  error(event: string, data?: Record<string, unknown>): void {
    this.emit("error", event, data);
  }
}
