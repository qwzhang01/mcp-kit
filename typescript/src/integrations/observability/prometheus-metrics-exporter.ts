/**
 * Prometheus metrics exporter for mcp-kit.
 *
 * Exposes a /metrics endpoint in the prometheus text exposition format.
 * Uses `prom-client` as the underlying metrics library.
 * Loaded via dynamicRequire to avoid hard dependency.
 */

import type { MetricPoint, MetricType, MetricExporter } from "../../observability.js";
import { dynamicRequire } from "../../utils/dynamic-require.js";

// ─── prom-client stubs ────────────────────────────────────────────────────────

interface PromClientModule {
  Registry: new () => PromRegistry;
  Counter: new (config: { name: string; help: string; labelNames?: string[]; registers?: PromRegistry[] }) => PromCounter;
  Gauge: new (config: { name: string; help: string; labelNames?: string[]; registers?: PromRegistry[] }) => PromGauge;
  Histogram: new (config: { name: string; help: string; labelNames?: string[]; buckets?: number[]; registers?: PromRegistry[] }) => PromHistogram;
  Summary: new (config: { name: string; help: string; labelNames?: string[]; registers?: PromRegistry[] }) => PromSummary;
}

interface PromRegistry {
  register(metric: PromMetric): void;
  metrics(): Promise<string>;
  contentType: string;
  clear(): void;
  getMetricsAsArray(): PromMetricInfo[];
}

interface PromMetric {
  name: string;
}

interface PromMetricInfo {
  name: string;
  type: string;
  help: string;
}

interface PromCounter {
  inc(labels: Record<string, string>, value?: number): void;
  reset(): void;
}

interface PromGauge {
  inc(labels: Record<string, string>, value?: number): void;
  dec(labels: Record<string, string>, value?: number): void;
  set(labels: Record<string, string>, value: number): void;
  reset(): void;
}

interface PromHistogram {
  observe(labels: Record<string, string>, value: number): void;
  reset(): void;
}

interface PromSummary {
  observe(labels: Record<string, string>, value: number): void;
  reset(): void;
}

// ─── PrometheusMetricsExporter ────────────────────────────────────────────────

export interface PrometheusMetricsExporterOptions {
  /** Default metric labels (e.g., { service: "my-app", env: "prod" }) */
  defaultLabels?: Record<string, string>;
  /** Default histogram buckets (default: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]) */
  defaultBuckets?: number[];
}

/**
 * Prometheus metrics exporter using `prom-client`.
 *
 * Implements the MetricExporter interface and exposes an HTTP-friendly
 * /metrics endpoint via `getMetrics()`.
 *
 * @example
 * ```ts
 * const exporter = new PrometheusMetricsExporter({
 *   defaultLabels: { service: "my-mcp-server" },
 * });
 * await exporter.init();
 *
 * // Register with ObservabilityMiddleware
 * const middleware = new ObservabilityMiddleware({
 *   metricExporter: exporter,
 * });
 *
 * // In your HTTP server:
 * app.get("/metrics", async (req, res) => {
 *   res.set("Content-Type", exporter.getContentType());
 *   res.send(await exporter.getMetrics());
 * });
 * ```
 */
export class PrometheusMetricsExporter implements MetricExporter {
  private registry!: PromRegistry;
  private promClient!: PromClientModule;
  private initialized = false;

  private readonly counters = new Map<string, PromCounter>();
  private readonly gauges = new Map<string, PromGauge>();
  private readonly histograms = new Map<string, PromHistogram>();
  private readonly summaries = new Map<string, PromSummary>();

  private readonly defaultLabels: Record<string, string>;
  private readonly defaultBuckets: number[];

  constructor(options: PrometheusMetricsExporterOptions = {}) {
    this.defaultLabels = options.defaultLabels ?? {};
    this.defaultBuckets = options.defaultBuckets ?? [
      0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
    ];
  }

  /**
   * Initialize prom-client. Must be called before using the exporter.
   */
  async init(): Promise<void> {
    this.promClient = await dynamicRequire<PromClientModule>(
      "prom-client",
      "npm install prom-client",
    );
    this.registry = new this.promClient.Registry();

    // Register default labels
    if (Object.keys(this.defaultLabels).length > 0) {
      // prom-client sets default labels at the registry level
      (this.registry as unknown as { setDefaultLabels: (labels: Record<string, string>) => void })
        .setDefaultLabels(this.defaultLabels);
    }

    this.initialized = true;
  }

  /**
   * Export metric points. Creates or updates the underlying prom-client metrics.
   * Implements MetricExporter interface.
   */
  export(metrics: MetricPoint[]): void {
    for (const metric of metrics) {
      this._exportSingle(metric);
    }
  }

  /**
   * Export a single metric point.
   */
  private _exportSingle(metric: MetricPoint): void {
    this._ensureInitialized();

    const { name, type, value, labels, help } = metric;
    const labelNames = labels ? Object.keys(labels) : [];
    const labelValues = labels ?? {};

    switch (type) {
      case "counter": {
        let counter = this.counters.get(name);
        if (!counter) {
          counter = new this.promClient.Counter({
            name,
            help: help ?? `${name} counter`,
            labelNames,
            registers: [this.registry],
          });
          this.counters.set(name, counter);
        }
        counter.inc(labelValues, typeof value === "number" ? value : 1);
        break;
      }
      case "gauge": {
        let gauge = this.gauges.get(name);
        if (!gauge) {
          gauge = new this.promClient.Gauge({
            name,
            help: help ?? `${name} gauge`,
            labelNames,
            registers: [this.registry],
          });
          this.gauges.set(name, gauge);
        }
        if (metric.operation === "inc") {
          gauge.inc(labelValues, typeof value === "number" ? value : 1);
        } else if (metric.operation === "dec") {
          gauge.dec(labelValues, typeof value === "number" ? value : 1);
        } else {
          gauge.set(labelValues, typeof value === "number" ? value : 0);
        }
        break;
      }
      case "histogram": {
        let histogram = this.histograms.get(name);
        if (!histogram) {
          histogram = new this.promClient.Histogram({
            name,
            help: help ?? `${name} histogram`,
            labelNames,
            buckets: this.defaultBuckets,
            registers: [this.registry],
          });
          this.histograms.set(name, histogram);
        }
        histogram.observe(labelValues, typeof value === "number" ? value : 0);
        break;
      }
      case "summary": {
        let summary = this.summaries.get(name);
        if (!summary) {
          summary = new this.promClient.Summary({
            name,
            help: help ?? `${name} summary`,
            labelNames,
            registers: [this.registry],
          });
          this.summaries.set(name, summary);
        }
        summary.observe(labelValues, typeof value === "number" ? value : 0);
        break;
      }
    }
  }

  /**
   * Get the Prometheus text exposition format output.
   * Suitable for serving at the /metrics HTTP endpoint.
   */
  async getMetrics(): Promise<string> {
    this._ensureInitialized();
    return this.registry.metrics();
  }

  /**
   * Get the Content-Type header value for Prometheus metrics.
   */
  getContentType(): string {
    this._ensureInitialized();
    return this.registry.contentType;
  }

  /**
   * Reset all metrics.
   */
  reset(): void {
    this._ensureInitialized();
    this.registry.clear();
    this.counters.clear();
    this.gauges.clear();
    this.histograms.clear();
    this.summaries.clear();
  }

  /**
   * Get the underlying prom-client registry for advanced usage.
   */
  getRegistry(): unknown {
    this._ensureInitialized();
    return this.registry;
  }

  private _ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error(
        "PrometheusMetricsExporter is not initialized. Call init() first.",
      );
    }
  }
}
