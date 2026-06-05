import { describe, it, expect, beforeEach } from "vitest";
import {
  // Module 5: Auth
  ApiKeyStrategy,
  JwtStrategy,
  CompositeAuthStrategy,
  RbacPolicy,
  ScopePolicy,
  AbacPolicy,
  AuthMiddleware,
  RequireAuth,
  extractTenantContext,
  // Module 6: Rate Limiting
  TokenBucket,
  LeakyBucket,
  SlidingWindowCounter,
  CircuitBreaker,
  RateLimitMiddleware,
  InMemoryRateLimiterStore,
  // Module 7: Validation
  Constraints,
  I18nMessageResolver,
  ValidatorRegistry,
  EnhancedValidationMiddleware,
  deprecated,
  // Module 8: Audit
  AuditMiddleware,
  AuditHashChain,
  InMemorySink,
  maskSensitiveFields,
  shouldSample,
  // Module 9: Observability
  ObservabilityMiddleware,
  MetricsCollector,
  StructuredLogger,
  HealthCheckRegistry,
  MetricNames,
  // Module 10: Sandbox
  SandboxMiddleware,
  Semaphore,
  IdempotencyStore,
  parseDuration,
  withTimeout,
  estimateSize,
  isWriteOperation,
} from "../src/index.js";
import { createToolContext } from "../src/types.js";
import { MCPKitError, ErrorCodes } from "../src/errors.js";
import type { ToolDescriptor, ToolContext } from "../src/types.js";
import { z } from "zod";

// ─── Test helpers ─────────────────────────────────────────────────────────────

function makeDescriptor(name = "test_tool"): ToolDescriptor {
  return {
    name,
    description: "Test tool",
    input_schema: { type: "object", properties: { q: { type: "string" } } },
  };
}

function makeCtx(name = "test_tool", args: Record<string, unknown> = {}): ToolContext {
  return createToolContext(makeDescriptor(name), args);
}

const noop = async () => "ok";

// ─── Module 5: Authentication & Authorization ─────────────────────────────────

describe("Module 5: Authentication & Authorization", () => {
  describe("ApiKeyStrategy", () => {
    it("authenticates with valid API key", async () => {
      const strategy = new ApiKeyStrategy(
        new Map([["secret-key", { id: "user1", roles: ["admin"] }]])
      );
      const principal = await strategy.authenticate({
        headers: { "x-api-key": "secret-key" },
      });
      expect(principal).toMatchObject({ id: "user1", roles: ["admin"] });
    });

    it("returns null for invalid API key", async () => {
      const strategy = new ApiKeyStrategy(new Map());
      const principal = await strategy.authenticate({
        headers: { "x-api-key": "wrong-key" },
      });
      expect(principal).toBeNull();
    });

    it("returns null when header is missing", async () => {
      const strategy = new ApiKeyStrategy(new Map());
      const principal = await strategy.authenticate({ headers: {} });
      expect(principal).toBeNull();
    });
  });

  describe("JwtStrategy", () => {
    it("authenticates with valid JWT", async () => {
      const strategy = new JwtStrategy({
        verify: async (token) => {
          if (token === "valid-token") {
            return { sub: "user1", roles: ["analyst"], tenant_id: "tenant1" };
          }
          return null;
        },
      });
      const principal = await strategy.authenticate({
        headers: { authorization: "Bearer valid-token" },
      });
      expect(principal).toMatchObject({ id: "user1", roles: ["analyst"] });
    });

    it("returns null for invalid JWT", async () => {
      const strategy = new JwtStrategy({
        verify: async () => null,
      });
      const principal = await strategy.authenticate({
        headers: { authorization: "Bearer invalid" },
      });
      expect(principal).toBeNull();
    });

    it("returns null when no Bearer header", async () => {
      const strategy = new JwtStrategy({ verify: async () => null });
      const principal = await strategy.authenticate({ headers: {} });
      expect(principal).toBeNull();
    });
  });

  describe("CompositeAuthStrategy", () => {
    it("tries strategies in order and returns first success", async () => {
      const apiKey = new ApiKeyStrategy(new Map([["key1", { id: "user1" }]]));
      const jwt = new JwtStrategy({ verify: async () => ({ sub: "user2" }) });
      const composite = new CompositeAuthStrategy([apiKey, jwt]);

      const principal = await composite.authenticate({
        headers: { "x-api-key": "key1" },
      });
      expect(principal?.id).toBe("user1");
    });

    it("falls through to next strategy on failure", async () => {
      const apiKey = new ApiKeyStrategy(new Map()); // no valid keys
      const jwt = new JwtStrategy({
        verify: async (t) => (t === "valid" ? { sub: "user2" } : null),
      });
      const composite = new CompositeAuthStrategy([apiKey, jwt]);

      const principal = await composite.authenticate({
        headers: { authorization: "Bearer valid" },
      });
      expect(principal?.id).toBe("user2");
    });

    it("returns null when all strategies fail", async () => {
      const composite = new CompositeAuthStrategy([
        new ApiKeyStrategy(new Map()),
      ]);
      const principal = await composite.authenticate({ headers: {} });
      expect(principal).toBeNull();
    });
  });

  describe("RbacPolicy", () => {
    it("allows when user has required role", () => {
      const policy = new RbacPolicy();
      const ctx = makeCtx();
      ctx.user = { id: "u1", roles: ["admin"] };
      const decision = policy.evaluate(ctx, { roles: ["admin"] });
      expect(decision.decision).toBe("allow");
    });

    it("denies when user lacks required role", () => {
      const policy = new RbacPolicy();
      const ctx = makeCtx();
      ctx.user = { id: "u1", roles: ["viewer"] };
      const decision = policy.evaluate(ctx, { roles: ["admin"] });
      expect(decision.decision).toBe("deny");
    });

    it("allows when no roles required", () => {
      const policy = new RbacPolicy();
      const ctx = makeCtx();
      const decision = policy.evaluate(ctx, {});
      expect(decision.decision).toBe("allow");
    });
  });

  describe("ScopePolicy", () => {
    it("allows when user has required scope", () => {
      const policy = new ScopePolicy();
      const ctx = makeCtx();
      ctx.user = { id: "u1", scopes: ["order:read", "order:write"] };
      const decision = policy.evaluate(ctx, { scopes: ["order:read"] });
      expect(decision.decision).toBe("allow");
    });

    it("denies when user lacks required scope", () => {
      const policy = new ScopePolicy();
      const ctx = makeCtx();
      ctx.user = { id: "u1", scopes: ["order:read"] };
      const decision = policy.evaluate(ctx, { scopes: ["order:write"] });
      expect(decision.decision).toBe("deny");
    });
  });

  describe("AbacPolicy", () => {
    it("allows when policy expression evaluates to true", () => {
      const policy = new AbacPolicy();
      const ctx = makeCtx();
      ctx.user = { id: "u1", dept: "engineering" };
      const decision = policy.evaluate(ctx, { policy: 'user.dept === "engineering"' });
      expect(decision.decision).toBe("allow");
    });

    it("denies when policy expression evaluates to false", () => {
      const policy = new AbacPolicy();
      const ctx = makeCtx();
      ctx.user = { id: "u1", dept: "sales" };
      const decision = policy.evaluate(ctx, { policy: 'user.dept === "engineering"' });
      expect(decision.decision).toBe("deny");
    });
  });

  describe("extractTenantContext", () => {
    it("extracts tenant context from user", () => {
      const ctx = makeCtx();
      ctx.user = { id: "u1", tenantId: "tenant1" };
      const tenant = extractTenantContext(ctx);
      expect(tenant?.tenantId).toBe("tenant1");
    });

    it("returns null when no tenant info", () => {
      const ctx = makeCtx();
      ctx.user = { id: "u1" };
      expect(extractTenantContext(ctx)).toBeNull();
    });
  });
});

// ─── Module 6: Rate Limiting & Quota ─────────────────────────────────────────

describe("Module 6: Rate Limiting & Quota", () => {
  describe("TokenBucket", () => {
    it("allows requests within capacity", () => {
      const bucket = new TokenBucket(10, 1);
      expect(bucket.tryConsume()).toBe(true);
      expect(bucket.tryConsume()).toBe(true);
    });

    it("denies requests when empty", () => {
      const bucket = new TokenBucket(2, 0); // no refill
      bucket.tryConsume();
      bucket.tryConsume();
      expect(bucket.tryConsume()).toBe(false);
    });
  });

  describe("LeakyBucket", () => {
    it("allows requests within capacity", () => {
      const bucket = new LeakyBucket(5, 0);
      expect(bucket.tryConsume()).toBe(true);
    });

    it("denies when at capacity", () => {
      const bucket = new LeakyBucket(2, 0);
      bucket.tryConsume();
      bucket.tryConsume();
      expect(bucket.tryConsume()).toBe(false);
    });
  });

  describe("SlidingWindowCounter", () => {
    it("allows requests within limit", () => {
      const counter = new SlidingWindowCounter(10, 60_000);
      expect(counter.tryConsume()).toBe(true);
    });

    it("denies when limit exceeded", () => {
      const counter = new SlidingWindowCounter(2, 60_000);
      counter.tryConsume();
      counter.tryConsume();
      expect(counter.tryConsume()).toBe(false);
    });
  });

  describe("CircuitBreaker", () => {
    it("starts in closed state", () => {
      const cb = new CircuitBreaker();
      expect(cb.getState()).toBe("closed");
      expect(cb.allowRequest()).toBe(true);
    });

    it("opens after failure threshold", () => {
      const cb = new CircuitBreaker({ failureThreshold: 3 });
      cb.recordFailure();
      cb.recordFailure();
      cb.recordFailure();
      expect(cb.getState()).toBe("open");
      expect(cb.allowRequest()).toBe(false);
    });

    it("closes after successful recovery", () => {
      const cb = new CircuitBreaker({
        failureThreshold: 1,
        recoveryTimeMs: 0,
        successThreshold: 1,
      });
      cb.recordFailure();
      expect(cb.getState()).toBe("open");

      // Wait for recovery window
      cb.allowRequest(); // transitions to half-open
      cb.recordSuccess();
      expect(cb.getState()).toBe("closed");
    });
  });

  describe("RateLimitMiddleware", () => {
    it("allows requests within rate limit", async () => {
      const store = new InMemoryRateLimiterStore();
      const middleware = new RateLimitMiddleware(store);
      const ctx = makeCtx();
      let called = false;
      await middleware.execute(ctx, async () => {
        called = true;
        return "ok";
      });
      expect(called).toBe(true);
    });
  });
});

// ─── Module 7: Validation & Schema ───────────────────────────────────────────

describe("Module 7: Validation & Schema", () => {
  describe("Constraints", () => {
    it("validates email format", () => {
      const schema = Constraints.email();
      expect(schema.safeParse("test@example.com").success).toBe(true);
      expect(schema.safeParse("not-an-email").success).toBe(false);
    });

    it("validates URL format", () => {
      const schema = Constraints.url();
      expect(schema.safeParse("https://example.com").success).toBe(true);
      expect(schema.safeParse("not-a-url").success).toBe(false);
    });

    it("validates UUID format", () => {
      const schema = Constraints.uuid();
      expect(schema.safeParse("550e8400-e29b-41d4-a716-446655440000").success).toBe(true);
      expect(schema.safeParse("not-a-uuid").success).toBe(false);
    });

    it("validates length constraints", () => {
      const schema = Constraints.length(3, 10);
      expect(schema.safeParse("hello").success).toBe(true);
      expect(schema.safeParse("hi").success).toBe(false);
      expect(schema.safeParse("this is too long string").success).toBe(false);
    });

    it("validates numeric range", () => {
      const schema = Constraints.range(1, 100);
      expect(schema.safeParse(50).success).toBe(true);
      expect(schema.safeParse(0).success).toBe(false);
      expect(schema.safeParse(101).success).toBe(false);
    });
  });

  describe("I18nMessageResolver", () => {
    it("resolves messages in English by default", () => {
      const resolver = new I18nMessageResolver("en");
      const msg = resolver.resolve("required");
      expect(msg).toBe("This field is required");
    });

    it("resolves messages in Chinese", () => {
      const resolver = new I18nMessageResolver("zh-CN");
      const msg = resolver.resolve("required");
      expect(msg).toBe("此字段为必填项");
    });

    it("falls back to English for unknown locale", () => {
      const resolver = new I18nMessageResolver("ja");
      const msg = resolver.resolve("required");
      expect(msg).toBeTruthy();
    });

    it("returns fallback for unknown code", () => {
      const resolver = new I18nMessageResolver();
      const msg = resolver.resolve("unknown-code", "default message");
      expect(msg).toBe("default message");
    });
  });

  describe("ValidatorRegistry", () => {
    it("registers and retrieves validators", () => {
      const registry = new ValidatorRegistry();
      const fn = async () => [];
      registry.register("test", fn);
      expect(registry.get("test")).toBe(fn);
    });

    it("runs all validators", async () => {
      const registry = new ValidatorRegistry();
      registry.register("v1", async () => [
        { path: ["field"], message: "error1", code: "E1", severity: "error" as const },
      ]);
      const issues = await registry.runAll("value", {
        args: {},
        toolName: "test",
        path: [],
      });
      expect(issues).toHaveLength(1);
    });
  });

  describe("EnhancedValidationMiddleware", () => {
    it("validates args against schema", async () => {
      const schemas = new Map([
        ["test_tool", z.object({ name: z.string().min(1) })],
      ]);
      const middleware = new EnhancedValidationMiddleware(schemas);
      const ctx = makeCtx("test_tool", { name: "" });

      await expect(middleware.execute(ctx, noop)).rejects.toThrow(MCPKitError);
    });

    it("passes valid args through", async () => {
      const schemas = new Map([
        ["test_tool", z.object({ name: z.string().min(1) })],
      ]);
      const middleware = new EnhancedValidationMiddleware(schemas);
      const ctx = makeCtx("test_tool", { name: "Alice" });

      const result = await middleware.execute(ctx, noop);
      expect(result).toBe("ok");
    });

    it("detects deprecated fields and adds warnings", async () => {
      const schemas = new Map([
        ["test_tool", z.object({ name: z.string().describe("[DEPRECATED] Use fullName instead") })],
      ]);
      const middleware = new EnhancedValidationMiddleware(schemas);
      const ctx = makeCtx("test_tool", { name: "Alice" });

      await middleware.execute(ctx, noop);
      const warnings = ctx.attributes.get("__validationWarnings__") as unknown[];
      expect(warnings).toBeDefined();
      expect(warnings.length).toBeGreaterThan(0);
    });
  });
});

// ─── Module 8: Audit & Compliance ────────────────────────────────────────────

describe("Module 8: Audit & Compliance", () => {
  describe("maskSensitiveFields", () => {
    it("masks fields matching default patterns", () => {
      const result = maskSensitiveFields({ password: "secret123", name: "Alice" });
      expect(result.password).not.toBe("secret123");
      expect(result.name).toBe("Alice");
    });

    it("masks explicitly listed fields", () => {
      const result = maskSensitiveFields(
        { phone: "13800138000", email: "test@example.com" },
        { fields: ["email"] }
      );
      expect(result.email).not.toBe("test@example.com");
    });

    it("masks nested sensitive fields", () => {
      const result = maskSensitiveFields({
        user: { password: "secret", name: "Alice" },
      });
      expect((result.user as Record<string, unknown>).password).not.toBe("secret");
      expect((result.user as Record<string, unknown>).name).toBe("Alice");
    });
  });

  describe("AuditHashChain", () => {
    it("signs events with hash chain", () => {
      const chain = new AuditHashChain();
      const event1 = chain.sign({
        eventId: "e1",
        traceId: "t1",
        timestamp: "2024-01-01T00:00:00Z",
        tool: "test_tool",
        durationMs: 100,
        success: true,
      });
      expect(event1.hash).toBeDefined();
      expect(event1.prevHash).toBe("genesis");

      const event2 = chain.sign({
        eventId: "e2",
        traceId: "t2",
        timestamp: "2024-01-01T00:00:01Z",
        tool: "test_tool",
        durationMs: 50,
        success: true,
      });
      expect(event2.prevHash).toBe(event1.hash);
    });

    it("verifies chain integrity", () => {
      const chain = new AuditHashChain();
      const events = [
        chain.sign({ eventId: "e1", traceId: "t1", timestamp: "2024-01-01T00:00:00Z", tool: "t", durationMs: 1, success: true }),
        chain.sign({ eventId: "e2", traceId: "t2", timestamp: "2024-01-01T00:00:01Z", tool: "t", durationMs: 1, success: true }),
      ];
      expect(AuditHashChain.verify(events)).toBe(true);
    });

    it("detects tampered events", () => {
      const chain = new AuditHashChain();
      const events = [
        chain.sign({ eventId: "e1", traceId: "t1", timestamp: "2024-01-01T00:00:00Z", tool: "t", durationMs: 1, success: true }),
      ];
      events[0] = { ...events[0], userId: "tampered" };
      expect(AuditHashChain.verify(events)).toBe(false);
    });
  });

  describe("AuditMiddleware", () => {
    it("records audit events on success", async () => {
      const sink = new InMemorySink();
      const middleware = new AuditMiddleware([sink]);
      const ctx = makeCtx();
      ctx.user = { id: "user1" };

      await middleware.execute(ctx, noop);

      expect(sink.events).toHaveLength(1);
      expect(sink.events[0].success).toBe(true);
      expect(sink.events[0].userId).toBe("user1");
    });

    it("records audit events on failure", async () => {
      const sink = new InMemorySink();
      const middleware = new AuditMiddleware([sink]);
      const ctx = makeCtx();

      await expect(
        middleware.execute(ctx, async () => { throw new Error("tool failed"); })
      ).rejects.toThrow("tool failed");

      expect(sink.events).toHaveLength(1);
      expect(sink.events[0].success).toBe(false);
      expect(sink.events[0].error).toBe("tool failed");
    });

    it("respects sampling configuration", async () => {
      const sink = new InMemorySink();
      const middleware = new AuditMiddleware([sink], {
        sampling: { rate: 0, neverAudit: [], alwaysAudit: [] },
      });
      const ctx = makeCtx();

      await middleware.execute(ctx, noop);
      expect(sink.events).toHaveLength(0); // sampled out
    });
  });

  describe("shouldSample", () => {
    it("always audits tools in alwaysAudit list", () => {
      expect(shouldSample("critical_tool", { rate: 0, alwaysAudit: ["critical_tool"] })).toBe(true);
    });

    it("never audits tools in neverAudit list", () => {
      expect(shouldSample("noisy_tool", { rate: 1, neverAudit: ["noisy_tool"] })).toBe(false);
    });
  });
});

// ─── Module 9: Observability ──────────────────────────────────────────────────

describe("Module 9: Observability", () => {
  describe("MetricsCollector", () => {
    it("increments counters", () => {
      const collector = new MetricsCollector();
      collector.increment(MetricNames.TOOL_CALLS_TOTAL, { tool: "test", status: "success" });
      collector.increment(MetricNames.TOOL_CALLS_TOTAL, { tool: "test", status: "success" });

      const metrics = collector.getMetrics();
      const metric = metrics.find(
        (m) => m.name === MetricNames.TOOL_CALLS_TOTAL && m.labels.status === "success"
      );
      expect(metric?.value).toBe(2);
    });

    it("tracks gauges", () => {
      const collector = new MetricsCollector();
      collector.gauge(MetricNames.CONCURRENT_CALLS, 5, { tool: "test" });

      const metrics = collector.getMetrics();
      const metric = metrics.find((m) => m.name === MetricNames.CONCURRENT_CALLS);
      expect(metric?.value).toBe(5);
    });

    it("exports Prometheus text format", () => {
      const collector = new MetricsCollector();
      collector.increment("test_counter", { label: "value" });

      const text = collector.getPrometheusText();
      expect(text).toContain("test_counter");
    });
  });

  describe("StructuredLogger", () => {
    it("outputs structured JSON logs", () => {
      const logs: unknown[] = [];
      const logger = new StructuredLogger({
        service: "test-service",
        output: (entry) => logs.push(entry),
      });

      logger.info("test message", { key: "value" }, "trace-123");

      expect(logs).toHaveLength(1);
      const entry = logs[0] as Record<string, unknown>;
      expect(entry.message).toBe("test message");
      expect(entry.traceId).toBe("trace-123");
      expect(entry.service).toBe("test-service");
    });

    it("respects log level filtering", () => {
      const logs: unknown[] = [];
      const logger = new StructuredLogger({
        level: "warn",
        output: (entry) => logs.push(entry),
      });

      logger.debug("debug message");
      logger.info("info message");
      logger.warn("warn message");

      expect(logs).toHaveLength(1);
    });
  });

  describe("HealthCheckRegistry", () => {
    it("returns healthy when all checks pass", async () => {
      const registry = new HealthCheckRegistry();
      registry.register("db", async () => ({ status: "healthy" }));

      const result = await registry.check();
      expect(result.status).toBe("healthy");
      expect(result.checks.db.status).toBe("healthy");
    });

    it("returns unhealthy when any check fails", async () => {
      const registry = new HealthCheckRegistry();
      registry.register("db", async () => ({ status: "unhealthy", message: "Connection refused" }));

      const result = await registry.check();
      expect(result.status).toBe("unhealthy");
    });

    it("handles check exceptions", async () => {
      const registry = new HealthCheckRegistry();
      registry.register("db", async () => { throw new Error("timeout"); });

      const result = await registry.check();
      expect(result.status).toBe("unhealthy");
      expect(result.checks.db.message).toBe("timeout");
    });
  });

  describe("ObservabilityMiddleware", () => {
    it("records metrics on successful tool call", async () => {
      const metrics = new MetricsCollector();
      const middleware = new ObservabilityMiddleware(metrics);
      const ctx = makeCtx();

      await middleware.execute(ctx, noop);

      const allMetrics = metrics.getMetrics();
      const callMetric = allMetrics.find(
        (m) => m.name === MetricNames.TOOL_CALLS_TOTAL && m.labels.status === "success"
      );
      expect(callMetric?.value).toBe(1);
    });

    it("records error metrics on failed tool call", async () => {
      const metrics = new MetricsCollector();
      const middleware = new ObservabilityMiddleware(metrics);
      const ctx = makeCtx();

      await expect(
        middleware.execute(ctx, async () => { throw new Error("fail"); })
      ).rejects.toThrow("fail");

      const allMetrics = metrics.getMetrics();
      const errorMetric = allMetrics.find((m) => m.name === MetricNames.TOOL_ERRORS_TOTAL);
      expect(errorMetric?.value).toBe(1);
    });

    it("creates spans for tool calls", async () => {
      const metrics = new MetricsCollector();
      const middleware = new ObservabilityMiddleware(metrics);
      const ctx = makeCtx();

      await middleware.execute(ctx, noop);

      const spans = middleware.getSpans();
      expect(spans).toHaveLength(1);
      expect(spans[0].name).toBe("mcp.tool.test_tool");
      expect(spans[0].status).toBe("ok");
    });
  });
});

// ─── Module 10: Sandbox & Safety ─────────────────────────────────────────────

describe("Module 10: Sandbox & Safety", () => {
  describe("parseDuration", () => {
    it("parses milliseconds", () => expect(parseDuration("500ms")).toBe(500));
    it("parses seconds", () => expect(parseDuration("10s")).toBe(10_000));
    it("parses minutes", () => expect(parseDuration("2m")).toBe(120_000));
    it("parses hours", () => expect(parseDuration("1h")).toBe(3_600_000));
    it("throws on invalid format", () => {
      expect(() => parseDuration("10x")).toThrow();
    });
  });

  describe("withTimeout", () => {
    it("resolves when promise completes in time", async () => {
      const result = await withTimeout(Promise.resolve("done"), 1000, "test");
      expect(result).toBe("done");
    });

    it("throws TIMEOUT_EXCEEDED when promise is too slow", async () => {
      const slow = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("never")), 10_000)
      );
      await expect(withTimeout(slow, 10, "test_tool")).rejects.toMatchObject({
        code: ErrorCodes.TIMEOUT_EXCEEDED,
      });
    });
  });

  describe("Semaphore", () => {
    it("allows up to max concurrent acquisitions", () => {
      const sem = new Semaphore(2);
      expect(sem.tryAcquire()).toBe(true);
      expect(sem.tryAcquire()).toBe(true);
      expect(sem.tryAcquire()).toBe(false);
    });

    it("releases slots correctly", () => {
      const sem = new Semaphore(1);
      sem.tryAcquire();
      expect(sem.tryAcquire()).toBe(false);
      sem.release();
      expect(sem.tryAcquire()).toBe(true);
    });
  });

  describe("IdempotencyStore", () => {
    it("returns null for new keys", () => {
      const store = new IdempotencyStore();
      expect(store.get("new-key")).toBeNull();
    });

    it("returns cached result for duplicate keys", () => {
      const store = new IdempotencyStore();
      store.set("key1", { result: "cached" });
      expect(store.get("key1")).toEqual({ result: "cached" });
    });

    it("returns null for expired keys", async () => {
      const store = new IdempotencyStore();
      store.set("key1", "result", 1); // 1ms TTL
      await new Promise((r) => setTimeout(r, 10));
      expect(store.get("key1")).toBeNull();
    });
  });

  describe("estimateSize", () => {
    it("estimates byte size of objects", () => {
      const size = estimateSize({ key: "value" });
      expect(size).toBeGreaterThan(0);
    });
  });

  describe("isWriteOperation", () => {
    it("detects write operations by name", () => {
      expect(isWriteOperation("create_order")).toBe(true);
      expect(isWriteOperation("update_user")).toBe(true);
      expect(isWriteOperation("delete_record")).toBe(true);
    });

    it("allows read operations", () => {
      expect(isWriteOperation("get_order")).toBe(false);
      expect(isWriteOperation("list_users")).toBe(false);
      expect(isWriteOperation("search_products")).toBe(false);
    });

    it("detects write operations by tags", () => {
      expect(isWriteOperation("my_tool", ["write"])).toBe(true);
      expect(isWriteOperation("my_tool", ["mutation"])).toBe(true);
    });
  });

  describe("SandboxMiddleware", () => {
    it("enforces timeout", async () => {
      const middleware = new SandboxMiddleware({ defaultTimeout: "10ms" });
      const ctx = makeCtx();

      await expect(
        middleware.execute(ctx, async () => {
          await new Promise((r) => setTimeout(r, 100));
          return "done";
        })
      ).rejects.toMatchObject({ code: ErrorCodes.TIMEOUT_EXCEEDED });
    });

    it("enforces concurrency limit", async () => {
      const middleware = new SandboxMiddleware();
      // Create a tool function with maxConcurrency metadata
      const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
      const toolFn = async () => "ok";
      mergeToolMiddlewareMeta(toolFn, { sandbox: { maxConcurrency: 1 } });

      const ctx1 = makeCtx();
      ctx1.attributes.set("__toolFn__", toolFn);
      const ctx2 = makeCtx();
      ctx2.attributes.set("__toolFn__", toolFn);

      // First call holds the semaphore
      const firstCall = middleware.execute(ctx1, async () => {
        await new Promise((r) => setTimeout(r, 50));
        return "first";
      });

      // Give first call time to acquire semaphore
      await new Promise((r) => setTimeout(r, 5));

      // Second call should be rejected immediately
      await expect(
        middleware.execute(ctx2, noop)
      ).rejects.toMatchObject({ code: ErrorCodes.CONCURRENCY_EXCEEDED });

      await firstCall;
    });

    it("blocks write operations in read-only mode", async () => {
      const middleware = new SandboxMiddleware({ readOnly: true });
      const ctx = makeCtx("create_order");

      await expect(middleware.execute(ctx, noop)).rejects.toMatchObject({
        code: ErrorCodes.READ_ONLY_VIOLATION,
      });
    });

    it("enforces input size limit", async () => {
      const middleware = new SandboxMiddleware({ maxInputBytes: 10 });
      const ctx = makeCtx("test_tool", { data: "a".repeat(100) });

      await expect(middleware.execute(ctx, noop)).rejects.toMatchObject({
        code: ErrorCodes.INPUT_TOO_LARGE,
      });
    });

    it("returns cached result for duplicate idempotent requests", async () => {
      const middleware = new SandboxMiddleware();

      // Create a tool function with idempotency key metadata using the proper helper
      const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
      const mockFn = async () => "first-result";
      mergeToolMiddlewareMeta(mockFn, { sandbox: { idempotencyKey: "order_id" } });

      const ctx1 = makeCtx("test_tool", { order_id: "O001" });
      ctx1.attributes.set("__toolFn__", mockFn);

      const ctx2 = makeCtx("test_tool", { order_id: "O001" });
      ctx2.attributes.set("__toolFn__", mockFn);

      const first = await middleware.execute(ctx1, async () => "first-result");
      const second = await middleware.execute(ctx2, async () => "second-result");

      expect(first).toBe("first-result");
      expect(second).toBe("first-result"); // cached
    });
  });
});
