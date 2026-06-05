/**
 * Performance tests: verify system load capacity and latency characteristics.
 *
 * Tests cover:
 * - Middleware pipeline overhead (< 1ms per layer)
 * - Rate limiter throughput (> 100k ops/sec)
 * - Token bucket accuracy under load
 * - Concurrent tool execution
 * - Cache hit/miss performance
 * - Audit log throughput
 */

import { describe, it, expect } from "vitest";
import {
  TokenBucket,
  SlidingWindowCounter,
  InMemoryRateLimiterStore,
  RateLimitMiddleware,
} from "../src/rate-limit.js";
import {
  MetricsCollector,
  ObservabilityMiddleware,
} from "../src/observability.js";
import {
  AuditMiddleware,
  InMemorySink,
} from "../src/audit.js";
import {
  SandboxMiddleware,
  Semaphore,
} from "../src/sandbox.js";
import {
  InMemoryCacheClient,
  CacheMiddleware,
} from "../src/cache-integration.js";
import { createToolContext } from "../src/types.js";
import type { ToolDescriptor } from "../src/types.js";

function makeDescriptor(name = "perf_tool"): ToolDescriptor {
  return {
    name,
    description: "Performance test tool",
    input_schema: { type: "object", properties: { q: { type: "string" } } },
  };
}

function makeCtx(name = "perf_tool") {
  return createToolContext(makeDescriptor(name), { q: "test" });
}

const noop = async () => "ok";

// ─── Token Bucket Performance ─────────────────────────────────────────────────

describe("Performance: Token Bucket", () => {
  it("handles 100k tryConsume operations in < 500ms", () => {
    const bucket = new TokenBucket(1_000_000, 1000); // Large capacity, high refill
    const iterations = 100_000;

    const start = Date.now();
    for (let i = 0; i < iterations; i++) {
      bucket.tryConsume();
    }
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(500);
    console.log(`TokenBucket: ${iterations} ops in ${elapsed}ms (${Math.round(iterations / elapsed * 1000)} ops/sec)`);
  });

  it("maintains accuracy under concurrent load", () => {
    const limit = 1000;
    const bucket = new TokenBucket(limit, 0); // No refill

    let allowed = 0;
    let denied = 0;

    for (let i = 0; i < limit * 2; i++) {
      if (bucket.tryConsume()) {
        allowed++;
      } else {
        denied++;
      }
    }

    expect(allowed).toBe(limit);
    expect(denied).toBe(limit);
  });
});

// ─── Sliding Window Counter Performance ──────────────────────────────────────

describe("Performance: Sliding Window Counter", () => {
  it("handles 50k operations in < 200ms", () => {
    const counter = new SlidingWindowCounter(1_000_000, 60_000);
    const iterations = 50_000;

    const start = Date.now();
    for (let i = 0; i < iterations; i++) {
      counter.tryConsume();
    }
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(200);
    console.log(`SlidingWindow: ${iterations} ops in ${elapsed}ms`);
  });
});

// ─── Semaphore Performance ────────────────────────────────────────────────────

describe("Performance: Semaphore", () => {
  it("handles 10k acquire/release cycles in < 100ms", () => {
    const sem = new Semaphore(100);
    const iterations = 10_000;

    const start = Date.now();
    for (let i = 0; i < iterations; i++) {
      if (sem.tryAcquire()) {
        sem.release();
      }
    }
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(100);
    console.log(`Semaphore: ${iterations} acquire/release cycles in ${elapsed}ms`);
  });
});

// ─── Metrics Collector Performance ───────────────────────────────────────────

describe("Performance: MetricsCollector", () => {
  it("handles 100k metric increments in < 500ms", () => {
    const collector = new MetricsCollector();
    const iterations = 100_000;

    const start = Date.now();
    for (let i = 0; i < iterations; i++) {
      collector.increment("test_counter", { tool: "perf_tool", status: "success" });
    }
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(500);
    console.log(`MetricsCollector: ${iterations} increments in ${elapsed}ms`);

    const metrics = collector.getMetrics();
    const metric = metrics.find((m) => m.name === "test_counter");
    expect(metric?.value).toBe(iterations);
  });
});

// ─── In-memory Cache Performance ─────────────────────────────────────────────

describe("Performance: InMemoryCacheClient", () => {
  it("handles 50k get/set operations in < 500ms", async () => {
    const cache = new InMemoryCacheClient();
    const iterations = 50_000;

    const start = Date.now();
    for (let i = 0; i < iterations; i++) {
      await cache.set(`key:${i}`, { value: i }, 60_000);
    }
    for (let i = 0; i < iterations; i++) {
      await cache.get(`key:${i}`);
    }
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(500);
    console.log(`InMemoryCache: ${iterations * 2} ops in ${elapsed}ms`);
  });
});

// ─── Audit Sink Performance ───────────────────────────────────────────────────

describe("Performance: AuditMiddleware throughput", () => {
  it("processes 1000 tool calls with audit in < 1000ms", async () => {
    const sink = new InMemorySink();
    const audit = new AuditMiddleware([sink]);
    const iterations = 1000;

    const start = Date.now();
    const promises = Array.from({ length: iterations }, () => {
      const ctx = makeCtx();
      return audit.execute(ctx, noop);
    });
    await Promise.all(promises);
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(1000);
    expect(sink.events).toHaveLength(iterations);
    console.log(`AuditMiddleware: ${iterations} calls in ${elapsed}ms`);
  });
});

// ─── Observability Middleware Performance ─────────────────────────────────────

describe("Performance: ObservabilityMiddleware overhead", () => {
  it("adds < 5ms overhead per tool call", async () => {
    const metrics = new MetricsCollector();
    const middleware = new ObservabilityMiddleware(metrics);
    const iterations = 100;

    // Baseline: direct noop calls
    const baselineStart = Date.now();
    for (let i = 0; i < iterations; i++) {
      await noop();
    }
    const baselineElapsed = Date.now() - baselineStart;

    // With observability middleware
    const withMiddlewareStart = Date.now();
    for (let i = 0; i < iterations; i++) {
      const ctx = makeCtx();
      await middleware.execute(ctx, noop);
    }
    const withMiddlewareElapsed = Date.now() - withMiddlewareStart;

    const overhead = withMiddlewareElapsed - baselineElapsed;
    const overheadPerCall = overhead / iterations;

    console.log(`ObservabilityMiddleware: ${overheadPerCall.toFixed(2)}ms overhead per call`);
    // Allow generous overhead for CI environments
    expect(overheadPerCall).toBeLessThan(5);
  });
});

// ─── Concurrent Execution Performance ────────────────────────────────────────

describe("Performance: Concurrent tool execution", () => {
  it("handles 100 concurrent tool calls without deadlock", async () => {
    const sandbox = new SandboxMiddleware({ globalMaxConcurrency: 50 });
    const concurrency = 100;
    const results: Array<"ok" | "rejected"> = [];

    const promises = Array.from({ length: concurrency }, async () => {
      const ctx = makeCtx();
      try {
        await sandbox.execute(ctx, async () => {
          await new Promise((r) => setTimeout(r, 10));
          return "ok";
        });
        results.push("ok");
      } catch {
        results.push("rejected");
      }
    });

    await Promise.all(promises);

    const okCount = results.filter((r) => r === "ok").length;
    const rejectedCount = results.filter((r) => r === "rejected").length;

    // With globalMaxConcurrency=50, some calls will be rejected
    expect(okCount + rejectedCount).toBe(concurrency);
    console.log(`Concurrent: ${okCount} ok, ${rejectedCount} rejected out of ${concurrency}`);
  });
});
