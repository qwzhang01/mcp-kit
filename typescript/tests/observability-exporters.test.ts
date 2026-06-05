import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ─── Mock fetch globally ──────────────────────────────────────────────────────

const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
vi.stubGlobal("fetch", mockFetch);

// ─── Mock dynamicRequire for prom-client ──────────────────────────────────────

const mockRegistryMetrics = vi.fn().mockResolvedValue("# TYPE test counter\ntest 0\n");
const mockRegistryContentType = "application/openmetrics-text; version=1.0.0; charset=utf-8";
const mockRegistryClear = vi.fn();
const mockRegistrySetDefaultLabels = vi.fn();

const mockRegistry = {
  metrics: mockRegistryMetrics,
  contentType: mockRegistryContentType,
  clear: mockRegistryClear,
  setDefaultLabels: mockRegistrySetDefaultLabels,
  register: vi.fn(),
  getMetricsAsArray: vi.fn().mockReturnValue([]),
};

const mockCounterInc = vi.fn();
const mockGaugeSet = vi.fn();
const mockGaugeInc = vi.fn();
const mockGaugeDec = vi.fn();
const mockHistogramObserve = vi.fn();
const mockSummaryObserve = vi.fn();

const MockPromRegistry = vi.fn(() => mockRegistry);
const MockPromCounter = vi.fn(() => ({ inc: mockCounterInc, reset: vi.fn() }));
const MockPromGauge = vi.fn(() => ({ set: mockGaugeSet, inc: mockGaugeInc, dec: mockGaugeDec, reset: vi.fn() }));
const MockPromHistogram = vi.fn(() => ({ observe: mockHistogramObserve, reset: vi.fn() }));
const MockPromSummary = vi.fn(() => ({ observe: mockSummaryObserve, reset: vi.fn() }));

vi.mock("../src/utils/dynamic-require.js", () => ({
  dynamicRequire: vi.fn(async (packageName: string) => {
    if (packageName === "prom-client") {
      return {
        Registry: MockPromRegistry,
        Counter: MockPromCounter,
        Gauge: MockPromGauge,
        Histogram: MockPromHistogram,
        Summary: MockPromSummary,
      };
    }
    throw new Error(`[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. Please install it: npm install ${packageName}`);
  }),
}));

// ─── OTLPTraceExporter Tests ──────────────────────────────────────────────────

describe("OTLPTraceExporter", () => {
  let OTLPTraceExporter: typeof import("../src/integrations/observability/otlp-trace-exporter.js").OTLPTraceExporter;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    const mod = await import("../src/integrations/observability/otlp-trace-exporter.js");
    OTLPTraceExporter = mod.OTLPTraceExporter;
  });

  afterEach(() => {
    // Clean up any timers
  });

  function createSpan(overrides: Partial<import("../src/observability.js").Span> = {}): import("../src/observability.js").Span {
    return {
      spanId: "span-1",
      traceId: "trace-1",
      name: "test-span",
      startTime: Date.now(),
      endTime: Date.now() + 100,
      status: "ok",
      attributes: { "key": "value" },
      events: [],
      setAttribute: vi.fn().mockReturnThis(),
      addEvent: vi.fn().mockReturnThis(),
      setStatus: vi.fn().mockReturnThis(),
      end: vi.fn(),
      ...overrides,
    };
  }

  describe("constructor", () => {
    it("should accept endpoint configuration", () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      expect(exporter).toBeDefined();
    });
  });

  describe("export()", () => {
    it("should buffer spans for later flush", () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      const span = createSpan();
      exporter.export([span]);

      // No fetch yet (buffered)
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should auto-flush when buffer reaches maxBatchSize", () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
        maxBatchSize: 2,
      });

      exporter.export([createSpan(), createSpan()]);

      // Should have triggered flush
      expect(mockFetch).toHaveBeenCalled();
    });

    it("should accept an array of spans", () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });

      const spans = [createSpan({ spanId: "1" }), createSpan({ spanId: "2" })];
      exporter.export(spans);

      // Spans should be buffered
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe("flush()", () => {
    it("should send buffered spans to the OTLP endpoint", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      exporter.export([createSpan()]);
      await exporter.flush();

      expect(mockFetch).toHaveBeenCalledWith(
        "http://localhost:4318/v1/traces",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
          }),
        }),
      );
    });

    it("should send OTLP JSON format payload", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      exporter.export([createSpan()]);
      await exporter.flush();

      const call = mockFetch.mock.calls[0];
      const body = JSON.parse(call[1].body);
      expect(body).toHaveProperty("resourceSpans");
      expect(body.resourceSpans).toHaveLength(1);
    });

    it("should include custom headers", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
        headers: { "X-API-Key": "secret" },
      });
      exporter.export([createSpan()]);
      await exporter.flush();

      expect(mockFetch).toHaveBeenCalledWith(
        "http://localhost:4318/v1/traces",
        expect.objectContaining({
          headers: expect.objectContaining({
            "X-API-Key": "secret",
          }),
        }),
      );
    });

    it("should re-queue spans on flush failure", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network error"));

      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      exporter.export([createSpan()]);
      await exporter.flush();

      // Should not throw, but re-queue spans
      // Flush again should retry
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200 });
      await exporter.flush();
    });

    it("should be a no-op if buffer is empty", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      await exporter.flush();

      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe("shutdown()", () => {
    it("should flush remaining spans and stop the timer", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });
      exporter.export([createSpan()]);
      await exporter.shutdown();

      expect(mockFetch).toHaveBeenCalled();
    });
  });

  describe("OTLP JSON conversion", () => {
    it("should group spans by traceId", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });

      exporter.export([
        createSpan({ traceId: "trace-A", spanId: "1" }),
        createSpan({ traceId: "trace-A", spanId: "2" }),
        createSpan({ traceId: "trace-B", spanId: "3" }),
      ]);
      await exporter.flush();

      const call = mockFetch.mock.calls[0];
      const body = JSON.parse(call[1].body);
      expect(body.resourceSpans).toHaveLength(2);
    });

    it("should include parentSpanId when present", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });

      exporter.export([createSpan({ parentSpanId: "parent-1" })]);
      await exporter.flush();

      const call = mockFetch.mock.calls[0];
      const body = JSON.parse(call[1].body);
      const otlpSpan = body.resourceSpans[0].scopeSpans[0].spans[0];
      expect(otlpSpan.parentSpanId).toBe("parent-1");
    });

    it("should convert span status to OTLP status codes", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });

      exporter.export([createSpan({ status: "error" })]);
      await exporter.flush();

      const call = mockFetch.mock.calls[0];
      const body = JSON.parse(call[1].body);
      const otlpSpan = body.resourceSpans[0].scopeSpans[0].spans[0];
      expect(otlpSpan.status.code).toBe(2); // ERROR
    });

    it("should convert attributes to OTLP key-value format", async () => {
      const exporter = new OTLPTraceExporter({
        endpoint: "http://localhost:4318/v1/traces",
      });

      exporter.export([createSpan({ attributes: { str: "hello", num: 42, bool: true } })]);
      await exporter.flush();

      const call = mockFetch.mock.calls[0];
      const body = JSON.parse(call[1].body);
      const attrs = body.resourceSpans[0].scopeSpans[0].spans[0].attributes;
      expect(attrs).toEqual(
        expect.arrayContaining([
          { key: "str", value: { stringValue: "hello" } },
          { key: "num", value: { doubleValue: 42 } },
          { key: "bool", value: { boolValue: true } },
        ]),
      );
    });
  });
});

// ─── PrometheusMetricsExporter Tests ──────────────────────────────────────────

describe("PrometheusMetricsExporter", () => {
  let PrometheusMetricsExporter: typeof import("../src/integrations/observability/prometheus-metrics-exporter.js").PrometheusMetricsExporter;

  beforeEach(async () => {
    vi.clearAllMocks();

    const mod = await import("../src/integrations/observability/prometheus-metrics-exporter.js");
    PrometheusMetricsExporter = mod.PrometheusMetricsExporter;
  });

  describe("init()", () => {
    it("should initialize the prom-client registry", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      expect(MockPromRegistry).toHaveBeenCalled();
    });

    it("should set default labels when provided", async () => {
      const exporter = new PrometheusMetricsExporter({
        defaultLabels: { service: "my-app", env: "test" },
      });
      await exporter.init();

      expect(mockRegistrySetDefaultLabels).toHaveBeenCalledWith({
        service: "my-app",
        env: "test",
      });
    });
  });

  describe("export()", () => {
    it("should throw if not initialized", async () => {
      const exporter = new PrometheusMetricsExporter();
      expect(() => exporter.export([{ name: "test", type: "counter", value: 1, labels: {}, timestamp: Date.now() }])).toThrow(
        /not initialized/,
      );
    });

    it("should export counter metrics", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "http_requests_total",
        type: "counter",
        value: 5,
        labels: { method: "GET" },
        timestamp: Date.now(),
      }]);

      expect(MockPromCounter).toHaveBeenCalledWith(
        expect.objectContaining({ name: "http_requests_total" }),
      );
      expect(mockCounterInc).toHaveBeenCalledWith({ method: "GET" }, 5);
    });

    it("should export gauge metrics with set operation", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "active_connections",
        type: "gauge",
        value: 42,
        labels: {},
        timestamp: Date.now(),
      }]);

      expect(MockPromGauge).toHaveBeenCalledWith(
        expect.objectContaining({ name: "active_connections" }),
      );
      expect(mockGaugeSet).toHaveBeenCalledWith({}, 42);
    });

    it("should export gauge metrics with inc operation", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "active_connections",
        type: "gauge",
        value: 1,
        labels: {},
        timestamp: Date.now(),
        operation: "inc",
      }]);

      expect(mockGaugeInc).toHaveBeenCalledWith({}, 1);
    });

    it("should export gauge metrics with dec operation", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "active_connections",
        type: "gauge",
        value: 1,
        labels: {},
        timestamp: Date.now(),
        operation: "dec",
      }]);

      expect(mockGaugeDec).toHaveBeenCalledWith({}, 1);
    });

    it("should export histogram metrics", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "request_duration_seconds",
        type: "histogram",
        value: 0.5,
        labels: { method: "POST" },
        timestamp: Date.now(),
      }]);

      expect(MockPromHistogram).toHaveBeenCalledWith(
        expect.objectContaining({ name: "request_duration_seconds" }),
      );
      expect(mockHistogramObserve).toHaveBeenCalledWith({ method: "POST" }, 0.5);
    });

    it("should export summary metrics", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "request_size_bytes",
        type: "summary",
        value: 1024,
        labels: {},
        timestamp: Date.now(),
      }]);

      expect(MockPromSummary).toHaveBeenCalledWith(
        expect.objectContaining({ name: "request_size_bytes" }),
      );
      expect(mockSummaryObserve).toHaveBeenCalledWith({}, 1024);
    });

    it("should handle multiple metrics in a single export call", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([
        { name: "requests_total", type: "counter", value: 1, labels: {}, timestamp: Date.now() },
        { name: "active_connections", type: "gauge", value: 5, labels: {}, timestamp: Date.now() },
      ]);

      expect(MockPromCounter).toHaveBeenCalled();
      expect(MockPromGauge).toHaveBeenCalled();
    });
  });

  describe("getMetrics()", () => {
    it("should throw if not initialized", async () => {
      const exporter = new PrometheusMetricsExporter();
      await expect(exporter.getMetrics()).rejects.toThrow(/not initialized/);
    });

    it("should return Prometheus text exposition format", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();
      const metrics = await exporter.getMetrics();

      expect(mockRegistryMetrics).toHaveBeenCalled();
      expect(typeof metrics).toBe("string");
    });
  });

  describe("getContentType()", () => {
    it("should return the correct Content-Type", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();
      const contentType = exporter.getContentType();

      expect(contentType).toBe(mockRegistryContentType);
    });
  });

  describe("reset()", () => {
    it("should clear the registry and internal maps", async () => {
      const exporter = new PrometheusMetricsExporter();
      await exporter.init();

      exporter.export([{
        name: "test_metric",
        type: "counter",
        value: 1,
        labels: {},
        timestamp: Date.now(),
      }]);

      exporter.reset();
      expect(mockRegistryClear).toHaveBeenCalled();
    });
  });
});
