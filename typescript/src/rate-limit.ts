import type { ToolContext } from "./types.js";
import type { Middleware, MiddlewareLifecycle } from "./middleware.js";
import { mergeToolMiddlewareMeta } from "./middleware.js";
import { MCPKitError, ErrorCodes } from "./errors.js";

// ─── Rate Limiting Algorithms ─────────────────────────────────────────────────

/**
 * Token bucket algorithm implementation.
 * Allows burst traffic while maintaining average rate.
 */
export class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(
    private readonly capacity: number,
    private readonly refillRate: number, // tokens per millisecond
  ) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  /**
   * Try to consume `count` tokens. Returns true if successful.
   */
  tryConsume(count = 1): boolean {
    this.refill();
    if (this.tokens >= count) {
      this.tokens -= count;
      return true;
    }
    return false;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    const newTokens = elapsed * this.refillRate;
    this.tokens = Math.min(this.capacity, this.tokens + newTokens);
    this.lastRefill = now;
  }

  getTokens(): number {
    this.refill();
    return this.tokens;
  }
}

/**
 * Leaky bucket algorithm implementation.
 * Smooths out burst traffic to a constant rate.
 */
export class LeakyBucket {
  private queue: number = 0;
  private lastLeak: number = Date.now();

  constructor(
    private readonly capacity: number,
    private readonly leakRate: number, // requests per millisecond
  ) {}

  tryConsume(): boolean {
    this.leak();
    if (this.queue < this.capacity) {
      this.queue++;
      return true;
    }
    return false;
  }

  private leak(): void {
    const now = Date.now();
    const elapsed = now - this.lastLeak;
    const leaked = Math.floor(elapsed * this.leakRate);
    this.queue = Math.max(0, this.queue - leaked);
    this.lastLeak = now;
  }
}

/**
 * Sliding window counter algorithm.
 * More accurate than fixed window, less memory than sliding log.
 */
export class SlidingWindowCounter {
  public currentWindow: number = 0;
  public previousWindow: number = 0;
  private windowStart: number = Date.now();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  tryConsume(): boolean {
    const now = Date.now();
    const elapsed = now - this.windowStart;

    if (elapsed >= this.windowMs) {
      // Slide the window
      this.previousWindow = this.currentWindow;
      this.currentWindow = 0;
      this.windowStart = now;
    }

    // Weighted count: current + fraction of previous window
    const fraction = Math.max(0, 1 - elapsed / this.windowMs);
    const count = this.currentWindow + Math.floor(this.previousWindow * fraction);

    if (count < this.limit) {
      this.currentWindow++;
      return true;
    }
    return false;
  }
}

// ─── Rate Limit Scope ─────────────────────────────────────────────────────────

export type RateLimitScope = "global" | "user" | "tenant" | "tool" | "ip";
export type RateLimitAlgorithm = "token-bucket" | "leaky-bucket" | "sliding-window";

/**
 * Configuration for a single rate limit rule.
 */
export interface RateLimitRule {
  /** Requests per minute */
  perMinute?: number;
  /** Requests per hour */
  perHour?: number;
  /** Requests per day */
  perDay?: number;
  /** Scope for this rule */
  scope?: RateLimitScope;
  /** Algorithm to use (default: token-bucket) */
  algorithm?: RateLimitAlgorithm;
}

/**
 * Configuration for quota management (long-period limits).
 */
export interface QuotaRule {
  /** Maximum requests per day */
  perDay?: number;
  /** Maximum requests per month */
  perMonth?: number;
  /** Scope for this quota */
  scope?: "user" | "tenant";
}

// ─── Rate Limiter Store ───────────────────────────────────────────────────────

/**
 * In-memory rate limiter store.
 * For distributed deployments, replace with a Redis-backed implementation.
 */
// ─── RateLimiterStore Interface ────────────────────────────────────────────────────

/**
 * Interface for rate limiter stores.
 * Both InMemoryRateLimiterStore and RedisRateLimiterStore implement this interface.
 */
export interface RateLimiterStore {
  connect?(): Promise<void>;
  increment(
    key: string,
    algorithm: RateLimitAlgorithm | string,
    maxRequests: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; remaining: number; retryAfterMs: number }>;
  reset(key: string, algorithm: RateLimitAlgorithm | string, windowMs: number): Promise<void>;
  checkQuota?(key: string, limit: number, periodMs: number): boolean;
  close?(): Promise<void>;
}

export class InMemoryRateLimiterStore implements RateLimiterStore {
  private readonly tokenBuckets = new Map<string, TokenBucket>();
  private readonly leakyBuckets = new Map<string, LeakyBucket>();
  private readonly slidingWindows = new Map<string, SlidingWindowCounter>();
  private readonly quotaCounters = new Map<string, { count: number; resetAt: number }>();

  getOrCreateTokenBucket(key: string, capacity: number, refillRatePerMs: number): TokenBucket {
    if (!this.tokenBuckets.has(key)) {
      this.tokenBuckets.set(key, new TokenBucket(capacity, refillRatePerMs));
    }
    return this.tokenBuckets.get(key)!;
  }

  getOrCreateLeakyBucket(key: string, capacity: number, leakRatePerMs: number): LeakyBucket {
    if (!this.leakyBuckets.has(key)) {
      this.leakyBuckets.set(key, new LeakyBucket(capacity, leakRatePerMs));
    }
    return this.leakyBuckets.get(key)!;
  }

  getOrCreateSlidingWindow(key: string, limit: number, windowMs: number): SlidingWindowCounter {
    if (!this.slidingWindows.has(key)) {
      this.slidingWindows.set(key, new SlidingWindowCounter(limit, windowMs));
    }
    return this.slidingWindows.get(key)!;
  }

  /**
   * Check and increment quota counter. Returns true if within quota.
   */
  checkQuota(key: string, limit: number, periodMs: number): boolean {
    const now = Date.now();
    const entry = this.quotaCounters.get(key);

    if (!entry || now >= entry.resetAt) {
      this.quotaCounters.set(key, { count: 1, resetAt: now + periodMs });
      return true;
    }

    if (entry.count >= limit) return false;
    entry.count++;
    return true;
  }

  /**
   * Increment the counter for a rate limit key.
   * Implements RateLimiterStore interface.
   */
  async increment(
    key: string,
    algorithm: RateLimitAlgorithm | string,
    maxRequests: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; remaining: number; retryAfterMs: number }> {
    const now = Date.now();
    switch (algorithm) {
      case "fixed_window":
      case "token_bucket": {
        const bucket = this.getOrCreateTokenBucket(key, maxRequests, maxRequests / windowMs);
        const allowed = bucket.tryConsume(1);
        const remaining = bucket.getTokens();
        return {
          allowed,
          remaining,
          retryAfterMs: allowed ? 0 : Math.ceil(windowMs / maxRequests),
        };
      }
      case "sliding_window":
      case "sliding_window_counter": {
        const window = this.getOrCreateSlidingWindow(key, maxRequests, windowMs);
        const allowed = window.tryConsume();
        return {
          allowed,
          remaining: Math.max(0, maxRequests - (window.currentWindow + window.previousWindow)),
          retryAfterMs: allowed ? 0 : windowMs,
        };
      }
      default: {
        // Fallback to fixed window
        const bucket = this.getOrCreateTokenBucket(key, maxRequests, maxRequests / windowMs);
        const allowed = bucket.tryConsume(1);
        const remaining = bucket.getTokens();
        return {
          allowed,
          remaining,
          retryAfterMs: allowed ? 0 : Math.ceil(windowMs / maxRequests),
        };
      }
    }
  }

  /**
   * Reset the counter for a rate limit key.
   * Implements RateLimiterStore interface.
   */
  async reset(key: string, _algorithm: RateLimitAlgorithm | string, _windowMs: number): Promise<void> {
    this.tokenBuckets.delete(key);
    this.leakyBuckets.delete(key);
    this.slidingWindows.delete(key);
    this.quotaCounters.delete(key);
  }
}

// ─── Circuit Breaker ──────────────────────────────────────────────────────────

export type CircuitState = "closed" | "open" | "half-open";

/**
 * Circuit breaker implementation.
 * Prevents cascading failures by fast-failing when error rate is high.
 */
export class CircuitBreaker {
  private state: CircuitState = "closed";
  private failureCount = 0;
  private successCount = 0;
  private lastFailureTime = 0;

  constructor(
    private readonly options: {
      /** Number of failures before opening the circuit */
      failureThreshold?: number;
      /** Time in ms to wait before attempting recovery (half-open) */
      recoveryTimeMs?: number;
      /** Number of successes in half-open state to close the circuit */
      successThreshold?: number;
    } = {}
  ) {}

  /**
   * Check if a request should be allowed through.
   * Returns false if the circuit is open.
   */
  allowRequest(): boolean {
    const threshold = this.options.failureThreshold ?? 5;
    const recoveryMs = this.options.recoveryTimeMs ?? 30_000;

    if (this.state === "closed") return true;

    if (this.state === "open") {
      if (Date.now() - this.lastFailureTime >= recoveryMs) {
        this.state = "half-open";
        this.successCount = 0;
        return true;
      }
      return false;
    }

    // half-open: allow one request through
    return true;
  }

  /** Record a successful request. */
  recordSuccess(): void {
    const successThreshold = this.options.successThreshold ?? 2;
    if (this.state === "half-open") {
      this.successCount++;
      if (this.successCount >= successThreshold) {
        this.state = "closed";
        this.failureCount = 0;
      }
    } else {
      this.failureCount = 0;
    }
  }

  /** Record a failed request. */
  recordFailure(): void {
    const threshold = this.options.failureThreshold ?? 5;
    this.failureCount++;
    this.lastFailureTime = Date.now();

    if (this.state === "half-open" || this.failureCount >= threshold) {
      this.state = "open";
    }
  }

  getState(): CircuitState {
    return this.state;
  }
}

// ─── RateLimitMiddleware ──────────────────────────────────────────────────────

/**
 * Rate limiting and quota middleware.
 * Runs at order=20 (after auth, before validation).
 *
 * Reads rate limit configuration from the tool's middleware metadata
 * (set via @RateLimit and @Quota decorators).
 */
export class RateLimitMiddleware implements Middleware {
  readonly order = 20;
  readonly name = "RateLimitMiddleware";
  readonly tags = ["rate-limiting", "reliability"];

  private readonly store: RateLimiterStore;
  private readonly circuitBreakers = new Map<string, CircuitBreaker>();

  constructor(store?: RateLimiterStore) {
    this.store = store ?? new InMemoryRateLimiterStore();
  }

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const { getToolMiddlewareMeta } = await import("./middleware.js");
    const fn = ctx.attributes.get("__toolFn__") as ((...args: unknown[]) => unknown) | undefined;
    const meta = fn ? getToolMiddlewareMeta(fn) : {};

    // Check circuit breaker
    const cbKey = `cb:${ctx.tool.name}`;
    if (!this.circuitBreakers.has(cbKey)) {
      this.circuitBreakers.set(cbKey, new CircuitBreaker());
    }
    const cb = this.circuitBreakers.get(cbKey)!;

    if (!cb.allowRequest()) {
      throw new MCPKitError(
        ErrorCodes.CIRCUIT_OPEN,
        `Circuit breaker is open for tool "${ctx.tool.name}". Service temporarily unavailable.`
      );
    }

    // Apply rate limit rules
    if (meta.rateLimit) {
      for (const rule of meta.rateLimit) {
        const allowed = await this._checkRateLimit(ctx, rule);
        if (!allowed) {
          throw new MCPKitError(
            ErrorCodes.RATE_LIMIT_EXCEEDED,
            `Rate limit exceeded for tool "${ctx.tool.name}" (scope: ${rule.scope ?? "global"})`
          );
        }
      }
    }

    // Apply quota rules
    if (meta.quota) {
      const allowed = this._checkQuota(ctx, meta.quota);
      if (!allowed) {
        throw new MCPKitError(
          ErrorCodes.QUOTA_EXCEEDED,
          `Quota exceeded for tool "${ctx.tool.name}" (scope: ${meta.quota.scope ?? "user"})`
        );
      }
    }

    try {
      const result = await next();
      cb.recordSuccess();
      return result;
    } catch (err) {
      // Only count non-rate-limit errors toward circuit breaker
      if (err instanceof MCPKitError && err.code !== ErrorCodes.RATE_LIMIT_EXCEEDED) {
        cb.recordFailure();
      }
      throw err;
    }
  }

  private async _checkRateLimit(
    ctx: ToolContext,
    rule: NonNullable<ReturnType<typeof import("./middleware.js")["getToolMiddlewareMeta"]>["rateLimit"]>[number]
  ): Promise<boolean> {
    const scope = rule.scope ?? "global";
    const scopeKey = this._getScopeKey(ctx, scope);
    const algorithm = rule.algorithm ?? "token-bucket";

    // Determine limit and window
    let limit: number;
    let windowMs: number;

    if (rule.perMinute) {
      limit = rule.perMinute;
      windowMs = 60_000;
    } else if (rule.perHour) {
      limit = rule.perHour;
      windowMs = 3_600_000;
    } else if (rule.perDay) {
      limit = rule.perDay;
      windowMs = 86_400_000;
    } else {
      return true; // No limit configured
    }

    const key = `rl:${ctx.tool.name}:${scope}:${scopeKey}`;

    const result = await this.store.increment(key, algorithm, limit, windowMs);
    return result.allowed;
  }

  private _checkQuota(
    ctx: ToolContext,
    quota: NonNullable<ReturnType<typeof import("./middleware.js")["getToolMiddlewareMeta"]>["quota"]>
  ): boolean {
    const scope = quota.scope ?? "user";
    const scopeKey = this._getScopeKey(ctx, scope);

    if (quota.perDay) {
      const key = `quota:day:${ctx.tool.name}:${scope}:${scopeKey}`;
      if (this.store.checkQuota && !this.store.checkQuota(key, quota.perDay, 86_400_000)) return false;
    }

    if (quota.perMonth) {
      const key = `quota:month:${ctx.tool.name}:${scope}:${scopeKey}`;
      if (this.store.checkQuota && !this.store.checkQuota(key, quota.perMonth, 30 * 86_400_000)) return false;
    }

    return true;
  }

  private _getScopeKey(ctx: ToolContext, scope: RateLimitScope): string {
    switch (scope) {
      case "user":
        return ctx.user?.id ?? "anonymous";
      case "tenant":
        return (ctx.user?.tenantId as string | undefined) ?? "default";
      case "tool":
        return ctx.tool.name;
      case "ip":
        return (ctx.attributes.get("__clientIp__") as string | undefined) ?? "unknown";
      case "global":
      default:
        return "global";
    }
  }
}

// ─── Decorators ───────────────────────────────────────────────────────────────

/**
 * Decorator that adds rate limiting to a tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Search" })
 * @RateLimit({ perMinute: 60, scope: "user" })
 * @RateLimit({ perMinute: 1000, scope: "global" })
 * async function search(q: string) { ... }
 * ```
 */
export function RateLimit(rule: RateLimitRule) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    const existing = (Reflect.getMetadata(
      Symbol.for("mcp-kit:tool-middleware-meta"),
      target
    ) as { rateLimit?: RateLimitRule[] } | undefined) ?? {};
    const rules = existing.rateLimit ?? [];
    rules.push(rule);
    mergeToolMiddlewareMeta(target, { rateLimit: rules });
  };
}

/**
 * Decorator that adds quota management to a tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Search" })
 * @Quota({ perDay: 10000, scope: "tenant" })
 * async function search(q: string) { ... }
 * ```
 */
export function Quota(rule: QuotaRule) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    mergeToolMiddlewareMeta(target, { quota: rule });
  };
}
