import type { ToolContext } from "./types.js";
import type { Middleware, MiddlewareLifecycle } from "./middleware.js";

// ─── OpenTelemetry-compatible Types ──────────────────────────────────────────

/**
 * Span status codes (aligned with OpenTelemetry spec).
 */
export type SpanStatus = "unset" | "ok" | "error";

/**
 * A lightweight span interface compatible with OpenTelemetry.
 * In production, replace with the actual @opentelemetry/api Span.
 */
export interface Span {
  spanId: string;
  traceId: string;
  parentSpanId?: string;
  name: string;
  startTime: number;
  endTime?: number;
  status: SpanStatus;
  attributes: Record<string, string | number | boolean>;
  events: Array<{ name: string; timestamp: number; attributes?: Record<string, unknown> }>;

  setAttribute(key: string, value: string | number | boolean): this;
  addEvent(name: string, attributes?: Record<string, unknown>): this;
  setStatus(status: SpanStatus, message?: string): this;
  end(): void;
}

/**
 * Span exporter interface.
 */
export interface SpanExporter {
  export(spans: Span[]): void | Promise<void>;
}

// ─── Metrics Types ────────────────────────────────────────────────────────────

/**
 * Metric types aligned with OpenTelemetry spec.
 */
export type MetricType = "counter" | "gauge" | "histogram" | "summary";

/**
 * A single metric data point.
 */
export interface MetricPoint {
  name: string;
  type: MetricType;
  value: number;
  labels: Record<string, string>;
  timestamp: number;
  /** Optional help text describing the metric */
  help?: string;
  /** Optional operation for gauge: 'inc', 'dec', or 'set' */
  operation?: "inc" | "dec" | "set";
}

/**
 * Metric exporter interface.
 */
export interface MetricExporter {
  export(metrics: MetricPoint[]): void | Promise<void>;
}

// ─── Structured Logger ────────────────────────────────────────────────────────

export type LogLevel = "debug" | "info" | "warn" | "error";

/**
 * Structured log entry with automatic traceId injection.
 */
export interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: string;
  traceId?: string;
  spanId?: string;
  service?: string;
  [key: string]: unknown;
}

/**
 * Structured logger that outputs JSON with traceId injection.
 */
export class StructuredLogger {
  constructor(
    private readonly options: {
      service?: string;
      level?: LogLevel;
      /** Custom output function (default: console.log) */
      output?: (entry: LogEntry) => void;
    } = {}
  ) {}

  private readonly levelOrder: Record<LogLevel, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
  };

  private shouldLog(level: LogLevel): boolean {
    const minLevel = this.options.level ?? "info";
    return this.levelOrder[level] >= this.levelOrder[minLevel];
  }

  private log(level: LogLevel, message: string, extra?: Record<string, unknown>, traceId?: string): void {
    if (!this.shouldLog(level)) return;

    const entry: LogEntry = {
      level,
      message,
      timestamp: new Date().toISOString(),
      service: this.options.service,
      ...(traceId ? { traceId } : {}),
      ...extra,
    };

    const output = this.options.output ?? ((e) => console.log(JSON.stringify(e)));
    output(entry);
  }

  debug(message: string, extra?: Record<string, unknown>, traceId?: string): void {
    this.log("debug", message, extra, traceId);
  }

  info(message: string, extra?: Record<string, unknown>, traceId?: string): void {
    this.log("info", message, extra, traceId);
  }

  warn(message: string, extra?: Record<string, unknown>, traceId?: string): void {
    this.log("warn", message, extra, traceId);
  }

  error(message: string, extra?: Record<string, unknown>, traceId?: string): void {
    this.log("error", message, extra, traceId);
  }
}

// ─── In-memory Tracer ─────────────────────────────────────────────────────────

/**
 * In-memory span implementation.
 * Replace with @opentelemetry/sdk-trace-node for production use.
 */
export class InMemorySpan implements Span {
  readonly spanId: string;
  readonly traceId: string;
  readonly name: string;
  readonly startTime: number;
  endTime?: number;
  status: SpanStatus = "unset";
  attributes: Record<string, string | number | boolean> = {};
  events: Array<{ name: string; timestamp: number; attributes?: Record<string, unknown> }> = [];

  constructor(
    name: string,
    traceId: string,
    private readonly onEnd?: (span: InMemorySpan) => void
  ) {
    this.spanId = crypto.randomUUID().slice(0, 16);
    this.traceId = traceId;
    this.name = name;
    this.startTime = Date.now();
  }

  setAttribute(key: string, value: string | number | boolean): this {
    this.attributes[key] = value;
    return this;
  }

  addEvent(name: string, attributes?: Record<string, unknown>): this {
    this.events.push({ name, timestamp: Date.now(), attributes });
    return this;
  }

  setStatus(status: SpanStatus, _message?: string): this {
    this.status = status;
    return this;
  }

  end(): void {
    this.endTime = Date.now();
    this.onEnd?.(this);
  }

  getDurationMs(): number {
    return (this.endTime ?? Date.now()) - this.startTime;
  }
}

// ─── Metrics Collector ────────────────────────────────────────────────────────

/**
 * Default metric names aligned with Module 9 spec.
 */
export const MetricNames = {
  TOOL_CALLS_TOTAL: "mcp_tool_calls_total",
  TOOL_DURATION_SECONDS: "mcp_tool_duration_seconds",
  TOOL_ERRORS_TOTAL: "mcp_tool_errors_total",
  RATE_LIMIT_THROTTLED: "mcp_ratelimit_throttled_total",
  AUTH_FAILURES: "mcp_auth_failures_total",
  CONCURRENT_CALLS: "mcp_concurrent_calls",
} as const;

/**
 * In-memory metrics collector.
 * Exposes metrics in Prometheus text format via getPrometheusText().
 */
export class MetricsCollector {
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();
  private readonly histograms = new Map<string, number[]>();

  increment(name: string, labels: Record<string, string> = {}, value = 1): void {
    const key = this._labelKey(name, labels);
    this.counters.set(key, (this.counters.get(key) ?? 0) + value);
  }

  gauge(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = this._labelKey(name, labels);
    this.gauges.set(key, value);
  }

  observe(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = this._labelKey(name, labels);
    const existing = this.histograms.get(key) ?? [];
    existing.push(value);
    this.histograms.set(key, existing);
  }

  /**
   * Get all metrics as data points.
   */
  getMetrics(): MetricPoint[] {
    const points: MetricPoint[] = [];
    const now = Date.now();

    for (const [key, value] of this.counters) {
      const { name, labels } = this._parseKey(key);
      points.push({ name, type: "counter", value, labels, timestamp: now });
    }

    for (const [key, value] of this.gauges) {
      const { name, labels } = this._parseKey(key);
      points.push({ name, type: "gauge", value, labels, timestamp: now });
    }

    return points;
  }

  /**
   * Export metrics in Prometheus text format.
   */
  getPrometheusText(): string {
    const lines: string[] = [];

    for (const [key, value] of this.counters) {
      const { name, labels } = this._parseKey(key);
      const labelStr = Object.entries(labels)
        .map(([k, v]) => `${k}="${v}"`)
        .join(",");
      lines.push(`${name}{${labelStr}} ${value}`);
    }

    for (const [key, value] of this.gauges) {
      const { name, labels } = this._parseKey(key);
      const labelStr = Object.entries(labels)
        .map(([k, v]) => `${k}="${v}"`)
        .join(",");
      lines.push(`${name}{${labelStr}} ${value}`);
    }

    for (const [key, values] of this.histograms) {
      const { name, labels } = this._parseKey(key);
      const labelStr = Object.entries(labels)
        .map(([k, v]) => `${k}="${v}"`)
        .join(",");
      const sum = values.reduce((a, b) => a + b, 0);
      const count = values.length;
      lines.push(`${name}_sum{${labelStr}} ${sum}`);
      lines.push(`${name}_count{${labelStr}} ${count}`);
    }

    return lines.join("\n");
  }

  private _labelKey(name: string, labels: Record<string, string>): string {
    const labelStr = Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(",");
    return `${name}|${labelStr}`;
  }

  private _parseKey(key: string): { name: string; labels: Record<string, string> } {
    const [name, labelStr] = key.split("|");
    const labels: Record<string, string> = {};
    if (labelStr) {
      for (const pair of labelStr.split(",")) {
        const [k, v] = pair.split("=");
        if (k && v) labels[k] = v;
      }
    }
    return { name, labels };
  }
}

// ─── Health Check ─────────────────────────────────────────────────────────────

export type HealthStatus = "healthy" | "degraded" | "unhealthy";

export interface HealthCheckResult {
  status: HealthStatus;
  checks: Record<string, { status: HealthStatus; message?: string }>;
  timestamp: string;
}

/**
 * Health check registry.
 * Register custom health checks for dependencies (DB, cache, etc.).
 */
export class HealthCheckRegistry {
  private readonly checks = new Map<string, () => Promise<{ status: HealthStatus; message?: string }>>();

  register(name: string, check: () => Promise<{ status: HealthStatus; message?: string }>): void {
    this.checks.set(name, check);
  }

  async check(): Promise<HealthCheckResult> {
    const results: Record<string, { status: HealthStatus; message?: string }> = {};
    let overallStatus: HealthStatus = "healthy";

    for (const [name, check] of this.checks) {
      try {
        const result = await check();
        results[name] = result;
        if (result.status === "unhealthy") overallStatus = "unhealthy";
        else if (result.status === "degraded" && overallStatus === "healthy") {
          overallStatus = "degraded";
        }
      } catch (err) {
        results[name] = {
          status: "unhealthy",
          message: err instanceof Error ? err.message : String(err),
        };
        overallStatus = "unhealthy";
      }
    }

    return {
      status: overallStatus,
      checks: results,
      timestamp: new Date().toISOString(),
    };
  }
}

// ─── ObservabilityMiddleware ──────────────────────────────────────────────────

/**
 * Observability middleware.
 * Runs at order=5 (outermost layer, wraps everything).
 *
 * Automatically creates spans, records metrics, and injects traceId into logs.
 */
export class ObservabilityMiddleware implements Middleware {
  readonly order = 5;
  readonly name = "ObservabilityMiddleware";
  readonly tags = ["observability", "tracing", "metrics"];

  private readonly completedSpans: InMemorySpan[] = [];
  private readonly concurrentCalls = new Map<string, number>();

  constructor(
    readonly metrics: MetricsCollector,
    private readonly logger?: StructuredLogger,
    private readonly spanExporter?: SpanExporter
  ) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const toolName = ctx.tool.name;

    // Create span
    const span = new InMemorySpan(
      `mcp.tool.${toolName}`,
      ctx.traceId,
      (s) => {
        this.completedSpans.push(s);
        if (this.spanExporter) {
          void this.spanExporter.export([s]);
        }
      }
    );

    span.setAttribute("mcp.tool.name", toolName);
    if (ctx.user?.id) span.setAttribute("mcp.user.id", ctx.user.id);

    // Track concurrency
    const current = (this.concurrentCalls.get(toolName) ?? 0) + 1;
    this.concurrentCalls.set(toolName, current);
    this.metrics.gauge(MetricNames.CONCURRENT_CALLS, current, { tool: toolName });

    // Attach span to context for downstream use
    ctx.attributes.set("__span__", span);

    const startTime = Date.now();

    try {
      this.logger?.debug(`Tool invocation started: ${toolName}`, {
        tool: toolName,
        args: Object.keys(ctx.args),
      }, ctx.traceId);

      const result = await next();

      const durationMs = Date.now() - startTime;
      span.setAttribute("mcp.duration_ms", durationMs);
      span.setStatus("ok");

      // Record metrics
      this.metrics.increment(MetricNames.TOOL_CALLS_TOTAL, { tool: toolName, status: "success" });
      this.metrics.observe(MetricNames.TOOL_DURATION_SECONDS, durationMs / 1000, { tool: toolName });

      this.logger?.info(`Tool invocation completed: ${toolName}`, {
        tool: toolName,
        durationMs,
        success: true,
      }, ctx.traceId);

      return result;
    } catch (err) {
      const durationMs = Date.now() - startTime;
      const errorMessage = err instanceof Error ? err.message : String(err);

      span.setAttribute("mcp.error", errorMessage);
      span.setStatus("error", errorMessage);

      this.metrics.increment(MetricNames.TOOL_CALLS_TOTAL, { tool: toolName, status: "error" });
      this.metrics.increment(MetricNames.TOOL_ERRORS_TOTAL, { tool: toolName });
      this.metrics.observe(MetricNames.TOOL_DURATION_SECONDS, durationMs / 1000, { tool: toolName });

      this.logger?.error(`Tool invocation failed: ${toolName}`, {
        tool: toolName,
        durationMs,
        error: errorMessage,
      }, ctx.traceId);

      throw err;
    } finally {
      span.end();
      const after = Math.max(0, (this.concurrentCalls.get(toolName) ?? 1) - 1);
      this.concurrentCalls.set(toolName, after);
      this.metrics.gauge(MetricNames.CONCURRENT_CALLS, after, { tool: toolName });
    }
  }

  /**
   * Get all completed spans (for testing/inspection).
   */
  getSpans(): InMemorySpan[] {
    return [...this.completedSpans];
  }
}

// ─── Global instances ─────────────────────────────────────────────────────────

/** Global metrics collector instance */
export const globalMetrics = new MetricsCollector();

/** Global health check registry */
export const globalHealthChecks = new HealthCheckRegistry();
