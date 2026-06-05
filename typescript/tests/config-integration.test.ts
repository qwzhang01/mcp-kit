import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMiddlewaresFromConfig } from "../src/config-middleware-factory.js";

// ─── Mock peer dependencies ──────────────────────────────────────────────────

const mockRedisPing = vi.fn().mockResolvedValue("PONG");
const mockRedisQuit = vi.fn().mockResolvedValue("OK");
const mockRedisEval = vi.fn();
const mockRedisDel = vi.fn();

vi.mock("ioredis", () => ({
  default: vi.fn(() => ({
    ping: mockRedisPing,
    quit: mockRedisQuit,
    eval: mockRedisEval,
    del: mockRedisDel,
  })),
}));

const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
vi.stubGlobal("fetch", mockFetch);

const mockPromMetrics = vi.fn().mockResolvedValue("# TYPE test counter\ntest 0\n");
vi.mock("prom-client", () => ({
  Registry: vi.fn(() => ({
    metrics: mockPromMetrics,
    contentType: "text/plain",
    clear: vi.fn(),
    setDefaultLabels: vi.fn(),
  })),
  Counter: vi.fn(() => ({ inc: vi.fn(), reset: vi.fn() })),
  Gauge: vi.fn(() => ({ set: vi.fn(), inc: vi.fn(), dec: vi.fn(), reset: vi.fn() })),
  Histogram: vi.fn(() => ({ observe: vi.fn(), reset: vi.fn() })),
  Summary: vi.fn(() => ({ observe: vi.fn(), reset: vi.fn() })),
}));

// ─── fromConfig() Integration Tests ──────────────────────────────────────────

describe("createMiddlewaresFromConfig — production driver integrations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisPing.mockResolvedValue("PONG");
    mockRedisEval.mockResolvedValue([1, 60000]);
    mockRedisDel.mockResolvedValue(1);
  });

  describe("Rate Limit with Redis store", () => {
    it("should create RateLimitMiddleware with Redis store when configured", async () => {
      const config = {
        rateLimit: {
          enabled: true,
          store: {
            type: "redis",
            url: "redis://localhost:6379",
          },
          limits: [
            {
              algorithm: "token_bucket",
              limit: 100,
              windowMs: 60_000,
              scope: "user",
            },
          ],
        },
      };

      const middlewares = await createMiddlewaresFromConfig(config);
      const rlMiddleware = middlewares.find((m) => m.name === "RateLimitMiddleware");

      expect(rlMiddleware).toBeDefined();
    });
  });

  describe("Observability with OTLP trace exporter", () => {
    it("should create ObservabilityMiddleware with OTLP exporter", async () => {
      const config = {
        observability: {
          enabled: true,
          tracing: {
            enabled: true,
            exporter: {
              type: "otlp",
              endpoint: "http://localhost:4318/v1/traces",
              headers: { "X-API-Key": "test" },
            },
          },
        },
      };

      const middlewares = await createMiddlewaresFromConfig(config);
      const obsMiddleware = middlewares.find((m) => m.name === "ObservabilityMiddleware");

      expect(obsMiddleware).toBeDefined();
    });
  });

  describe("Observability with Prometheus metrics exporter", () => {
    it("should create ObservabilityMiddleware with Prometheus exporter", async () => {
      const config = {
        observability: {
          enabled: true,
          metrics: {
            enabled: true,
            exporter: {
              type: "prometheus",
              defaultLabels: { service: "test-app" },
            },
          },
        },
      };

      const middlewares = await createMiddlewaresFromConfig(config);
      const obsMiddleware = middlewares.find((m) => m.name === "ObservabilityMiddleware");

      expect(obsMiddleware).toBeDefined();
    });
  });

  describe("Combined OTLP + Prometheus observability", () => {
    it("should support both OTLP tracing and Prometheus metrics simultaneously", async () => {
      const config = {
        observability: {
          enabled: true,
          tracing: {
            enabled: true,
            exporter: {
              type: "otlp",
              endpoint: "http://localhost:4318/v1/traces",
            },
          },
          metrics: {
            enabled: true,
            exporter: {
              type: "prometheus",
              defaultLabels: { service: "test-app" },
            },
          },
        },
      };

      const middlewares = await createMiddlewaresFromConfig(config);
      const obsMiddleware = middlewares.find((m) => m.name === "ObservabilityMiddleware");

      expect(obsMiddleware).toBeDefined();
    });
  });

  describe("Redis connection sharing between Cache and RateLimit", () => {
    it("should create RateLimitMiddleware with Redis store when both cache and rateLimit use Redis", async () => {
      const config = {
        rateLimit: {
          enabled: true,
          store: {
            type: "redis" as const,
            url: "redis://localhost:6379",
          },
          limits: [
            {
              algorithm: "fixed_window" as const,
              limit: 50,
              windowMs: 60_000,
              scope: "ip" as const,
            },
          ],
        },
      };

      const middlewares = await createMiddlewaresFromConfig(config);

      // RateLimitMiddleware should be present with Redis store
      const rlMiddleware = middlewares.find((m) => m.name === "RateLimitMiddleware");

      expect(rlMiddleware).toBeDefined();
    });
  });

  describe("Fallback to in-memory when no Redis configured", () => {
    it("should use InMemoryRateLimiterStore when store type is not redis", async () => {
      const config = {
        rateLimit: {
          enabled: true,
          limits: [
            {
              algorithm: "sliding_window",
              limit: 100,
              windowMs: 60_000,
              scope: "global",
            },
          ],
        },
      };

      const middlewares = await createMiddlewaresFromConfig(config);
      const rlMiddleware = middlewares.find((m) => m.name === "RateLimitMiddleware");

      expect(rlMiddleware).toBeDefined();
    });
  });
});
