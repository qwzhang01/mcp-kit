/**
 * OTLP (OpenTelemetry Protocol) trace exporter for mcp-kit.
 *
 * Exports spans to an OTLP-compatible endpoint (e.g., Jaeger, Tempo, Honeycomb).
 * Uses HTTP/JSON protocol for simplicity — no protobuf dependency needed.
 */

import type { Span, SpanStatus, SpanExporter } from "../../observability.js";

// ─── OTLP Trace Exporter ──────────────────────────────────────────────────────

export interface OTLPTraceExporterOptions {
  /** OTLP HTTP endpoint (e.g., "http://localhost:4318/v1/traces") */
  endpoint: string;
  /** Additional headers to send with each export (e.g., API keys) */
  headers?: Record<string, string>;
  /** Export timeout in ms (default: 10000) */
  timeoutMs?: number;
  /** Max batch size before flushing (default: 512) */
  maxBatchSize?: number;
  /** Export interval in ms (default: 5000) */
  exportIntervalMs?: number;
}

/**
 * OTLP HTTP/JSON trace exporter that implements the SpanExporter interface.
 *
 * Converts mcp-kit spans to OTLP JSON format and sends them to a
 * compatible endpoint via HTTP POST.
 *
 * @example
 * ```ts
 * const exporter = new OTLPTraceExporter({
 *   endpoint: "http://localhost:4318/v1/traces",
 *   headers: { "X-API-Key": "my-key" },
 * });
 *
 * // Register with ObservabilityMiddleware
 * const middleware = new ObservabilityMiddleware({
 *   spanExporter: exporter,
 * });
 * ```
 */
export class OTLPTraceExporter implements SpanExporter {
  private readonly endpoint: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly maxBatchSize: number;
  private readonly exportIntervalMs: number;

  private buffer: Span[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: OTLPTraceExporterOptions) {
    this.endpoint = options.endpoint;
    this.headers = options.headers ?? {};
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxBatchSize = options.maxBatchSize ?? 512;
    this.exportIntervalMs = options.exportIntervalMs ?? 5_000;

    // Start periodic flush
    this.flushTimer = setInterval(() => this.flush(), this.exportIntervalMs);
    this.flushTimer.unref?.(); // Don't keep process alive
  }

  /**
   * Export spans (buffered).
   * Implements SpanExporter interface.
   */
  export(spans: Span[]): void {
    this.buffer.push(...spans);

    if (this.buffer.length >= this.maxBatchSize) {
      this.flush().catch(() => {
        // Silently ignore flush errors in buffered mode
      });
    }
  }

  /**
   * Flush all buffered spans to the OTLP endpoint.
   */
  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;

    const spans = this.buffer.splice(0);
    const payload = this._toOTLPJson(spans);

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
      timeout.unref?.();

      await fetch(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...this.headers,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeout);
    } catch (err) {
      // Re-queue failed spans for retry
      this.buffer.unshift(...spans.slice(0, this.maxBatchSize));
      // Log but don't throw — observability should never break the app
      console.error(
        `[OTLPTraceExporter] Failed to export ${spans.length} spans: ` +
        `${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Shutdown the exporter, flushing any remaining spans.
   */
  async shutdown(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();
  }

  /**
   * Convert mcp-kit spans to OTLP JSON format.
   *
   * @see https://opentelemetry.io/docs/specs/otlp/#json-encoding
   */
  private _toOTLPJson(spans: Span[]): object {
    // Group spans by trace ID
    const traceGroups = new Map<string, Span[]>();
    for (const span of spans) {
      const traceId = span.traceId ?? span.spanId;
      if (!traceGroups.has(traceId)) {
        traceGroups.set(traceId, []);
      }
      traceGroups.get(traceId)!.push(span);
    }

    const resourceSpans = Array.from(traceGroups.entries()).map(([traceId, traceSpans]) => ({
      resource: {
        attributes: [
          { key: "service.name", value: { stringValue: "mcp-kit-service" } },
        ],
      },
      scopeSpans: [
        {
          scope: { name: "mcp-kit" },
          spans: traceSpans.map((span) => this._convertSpan(span, traceId)),
        },
      ],
    }));

    return { resourceSpans };
  }

  private _convertSpan(span: Span, traceId: string): object {
    return {
      traceId,
      spanId: span.spanId,
      parentSpanId: span.parentSpanId,
      name: span.name,
      kind: 1, // INTERNAL
      startTimeUnixNano: this._toNano(span.startTime),
      endTimeUnixNano: this._toNano(span.endTime),
      status: this._toStatus(span.status),
      attributes: this._toAttributes(span.attributes),
    };
  }

  private _toNano(time: Date | number | undefined): string {
    if (!time) return "0";
    const ms = typeof time === "number" ? time : time.getTime();
    return String(ms * 1_000_000);
  }

  private _toStatus(status: SpanStatus | undefined): object {
    if (!status) return { code: 0 }; // UNSET
    switch (status) {
      case "ok":
        return { code: 1 }; // OK
      case "error":
        return { code: 2 }; // ERROR
      default:
        return { code: 0 }; // UNSET
    }
  }

  private _toAttributes(attrs: Record<string, unknown> | undefined): object[] {
    if (!attrs) return [];
    return Object.entries(attrs).map(([key, value]) => ({
      key,
      value: this._toAttributeValue(value),
    }));
  }

  private _toAttributeValue(value: unknown): object {
    if (typeof value === "string") return { stringValue: value };
    if (typeof value === "number") return { doubleValue: value };
    if (typeof value === "boolean") return { boolValue: value };
    return { stringValue: String(value) };
  }
}
