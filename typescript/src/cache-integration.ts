/**
 * Cache Integration for mcp-kit.
 *
 * Provides:
 * - Redis-backed CacheIntegration (ioredis)
 * - @Cacheable / @CacheEvict / @CachePut decorators
 * - Cache breakdown protection (Redis SET NX PX mutex)
 * - Key prefix (namespace) support
 * - In-memory cache for testing
 * - IntegrationModule lifecycle support
 */

import "reflect-metadata";
import type { IntegrationModule } from "./application.js";
import type { ToolContext } from "./types.js";
import type { Middleware } from "./middleware.js";
import type { InMemoryRateLimiterStore } from "./rate-limit.js";

// ─── Cache Client Interface ───────────────────────────────────────────────────

export interface CacheClient {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlMs?: number): Promise<void>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  increment(key: string, by?: number): Promise<number>;
  setNx(key: string, value: unknown, ttlMs?: number): Promise<boolean>;
  ttl(key: string): Promise<number>;
  /** Scan and delete keys matching a pattern */
  deletePattern(pattern: string): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

// ─── In-memory Cache Client ───────────────────────────────────────────────────

export class InMemoryCacheClient implements CacheClient {
  private readonly store = new Map<string, { value: unknown; expiresAt: number | null }>();
  private readonly counters = new Map<string, number>();

  async get<T = unknown>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value as T;
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    this.store.set(key, { value, expiresAt: ttlMs ? Date.now() + ttlMs : null });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
    this.counters.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async increment(key: string, by = 1): Promise<number> {
    const current = this.counters.get(key) ?? 0;
    const next = current + by;
    this.counters.set(key, next);
    return next;
  }

  async setNx(key: string, value: unknown, ttlMs?: number): Promise<boolean> {
    if (await this.exists(key)) return false;
    await this.set(key, value, ttlMs);
    return true;
  }

  async ttl(key: string): Promise<number> {
    const entry = this.store.get(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    const remaining = entry.expiresAt - Date.now();
    return remaining > 0 ? remaining : -2;
  }

  async deletePattern(pattern: string): Promise<void> {
    const regex = new RegExp("^" + pattern.replace(/\*/g, ".*") + "$");
    for (const key of this.store.keys()) {
      if (regex.test(key)) this.store.delete(key);
    }
    for (const key of this.counters.keys()) {
      if (regex.test(key)) this.counters.delete(key);
    }
  }

  async flush(): Promise<void> {
    this.store.clear();
    this.counters.clear();
  }

  async close(): Promise<void> {}

  keys(): string[] {
    return Array.from(this.store.keys());
  }
}

// ─── Redis Cache Client (ioredis) ─────────────────────────────────────────────

export interface RedisCacheClientOptions {
  url: string;
  keyPrefix?: string;
}

/**
 * Redis-backed cache client using ioredis.
 */
export class RedisCacheClient implements CacheClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private redis: any;
  private readonly keyPrefix: string;

  constructor(private readonly options: RedisCacheClientOptions) {
    this.keyPrefix = options.keyPrefix ?? "";
  }

  async connect(): Promise<void> {
    const { dynamicRequire } = await import("./utils/dynamic-require.js");
    const Redis = await dynamicRequire<Record<string, unknown>>("ioredis", "npm install ioredis");
    const RedisClient = (Redis.default ?? Redis) as unknown as new (url: string) => typeof this.redis;
    this.redis = new RedisClient(this.options.url);
  }

  private k(key: string): string {
    return this.keyPrefix + key;
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const val = await this.redis.get(this.k(key));
    if (val === null) return null;
    return JSON.parse(val) as T;
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    const serialized = JSON.stringify(value);
    if (ttlMs) {
      await this.redis.set(this.k(key), serialized, "PX", ttlMs);
    } else {
      await this.redis.set(this.k(key), serialized);
    }
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(this.k(key));
  }

  async exists(key: string): Promise<boolean> {
    return (await this.redis.exists(this.k(key))) === 1;
  }

  async increment(key: string, by = 1): Promise<number> {
    return this.redis.incrby(this.k(key), by);
  }

  async setNx(key: string, value: unknown, ttlMs?: number): Promise<boolean> {
    const serialized = JSON.stringify(value);
    let result: string | null;
    if (ttlMs) {
      result = await this.redis.set(this.k(key), serialized, "NX", "PX", ttlMs);
    } else {
      result = await this.redis.set(this.k(key), serialized, "NX");
    }
    return result === "OK";
  }

  async ttl(key: string): Promise<number> {
    const ms = await this.redis.pttl(this.k(key));
    return ms;
  }

  async deletePattern(pattern: string): Promise<void> {
    const fullPattern = this.keyPrefix + pattern;
    let cursor = "0";
    do {
      const [nextCursor, keys] = await this.redis.scan(cursor, "MATCH", fullPattern, "COUNT", 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await this.redis.del(...keys);
      }
    } while (cursor !== "0");
  }

  async flush(): Promise<void> {
    if (this.keyPrefix) {
      await this.deletePattern("*");
    } else {
      await this.redis.flushdb();
    }
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

// ─── Cache Key Utilities ──────────────────────────────────────────────────────

export type CacheKeyStrategy = "args" | "user" | "tenant" | "global" | "custom";

/**
 * Interpolate {paramName} placeholders in a key template using method args.
 */
export function interpolateKey(template: string, args: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(args[name] ?? ""));
}

export function buildCacheKey(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
  strategy: CacheKeyStrategy,
  customKey?: string
): string {
  const base = `mcp:cache:${toolName}`;
  switch (strategy) {
    case "args": {
      const argsHash = JSON.stringify(args);
      return `${base}:args:${Buffer.from(argsHash).toString("base64url").slice(0, 32)}`;
    }
    case "user":
      return `${base}:user:${ctx.user?.id ?? "anonymous"}:${JSON.stringify(args)}`;
    case "tenant":
      return `${base}:tenant:${(ctx.user?.tenantId as string | undefined) ?? "default"}:${JSON.stringify(args)}`;
    case "global":
      return `${base}:global`;
    case "custom":
      return customKey ?? base;
    default:
      return base;
  }
}

// ─── Cache Breakdown Protection ───────────────────────────────────────────────

export class CacheMutex {
  private readonly locks = new Map<string, Promise<void>>();

  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    while (this.locks.has(key)) {
      await this.locks.get(key);
    }
    let resolve!: () => void;
    const lock = new Promise<void>((r) => { resolve = r; });
    this.locks.set(key, lock);
    try {
      return await fn();
    } finally {
      this.locks.delete(key);
      resolve();
    }
  }
}

// ─── Decorators ───────────────────────────────────────────────────────────────

const CACHE_META_KEY = Symbol("mcp-kit:cache");

export interface CacheableOptions {
  /** Key template with {paramName} interpolation */
  key: string;
  /** TTL in seconds */
  ttl: number;
  /** Protect against cache breakdown (default: true) */
  protectBreakdown?: boolean;
}

export interface CacheEvictOptions {
  /** Key template with {paramName} interpolation */
  key: string;
  /** Delete all keys matching the pattern (default: false) */
  allEntries?: boolean;
}

export interface CachePutOptions {
  /** Key template with {paramName} interpolation */
  key: string;
  /** TTL in seconds */
  ttl: number;
}

/**
 * Decorator that caches the method's return value.
 *
 * @example
 * ```ts
 * @Cacheable({ key: "user:{userId}", ttl: 600 })
 * async getUser(userId: string): Promise<User> { ... }
 * ```
 */
export function Cacheable(options: CacheableOptions) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: object, propertyKey: string, descriptor: PropertyDescriptor) {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;
    Reflect.defineMetadata(CACHE_META_KEY, { type: "cacheable", ...options }, original);
    return descriptor;
  };
}

/**
 * Decorator that evicts cache entries after the method executes.
 *
 * @example
 * ```ts
 * @CacheEvict({ key: "user:{userId}" })
 * async updateUser(userId: string, data: Partial<User>): Promise<void> { ... }
 * ```
 */
export function CacheEvict(options: CacheEvictOptions) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: object, propertyKey: string, descriptor: PropertyDescriptor) {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;
    Reflect.defineMetadata(CACHE_META_KEY, { type: "evict", ...options }, original);
    return descriptor;
  };
}

/**
 * Decorator that always executes the method and updates the cache.
 *
 * @example
 * ```ts
 * @CachePut({ key: "user:{userId}", ttl: 600 })
 * async refreshUser(userId: string): Promise<User> { ... }
 * ```
 */
export function CachePut(options: CachePutOptions) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: object, propertyKey: string, descriptor: PropertyDescriptor) {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;
    Reflect.defineMetadata(CACHE_META_KEY, { type: "put", ...options }, original);
    return descriptor;
  };
}

// ─── CacheIntegration ─────────────────────────────────────────────────────────

export interface CacheIntegrationConfig {
  url: string;
  /** Global key prefix for namespace isolation (default: "") */
  keyPrefix?: string;
}

/**
 * Cache integration module backed by Redis (ioredis).
 *
 * @example
 * ```ts
 * const cache = new CacheIntegration({ url: "redis://localhost:6379", keyPrefix: "myapp:" });
 * app.registerIntegration(cache);
 * ```
 */
export class CacheIntegration implements IntegrationModule {
  private readonly client: RedisCacheClient;
  private readonly mutex = new CacheMutex();

  constructor(private readonly config: CacheIntegrationConfig) {
    this.client = new RedisCacheClient({
      url: config.url,
      keyPrefix: config.keyPrefix,
    });
  }

  async onInit(): Promise<void> {
    await this.client.connect();
  }

  async onShutdown(): Promise<void> {
    await this.client.close();
  }

  /** Get the underlying cache client */
  getClient(): CacheClient {
    return this.client;
  }

  /**
   * Get a value from cache.
   */
  async get<T = unknown>(key: string): Promise<T | null> {
    return this.client.get<T>(key);
  }

  /**
   * Set a value in cache with optional TTL (seconds).
   */
  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    await this.client.set(key, value, ttlSeconds ? ttlSeconds * 1000 : undefined);
  }

  /**
   * Delete a key from cache.
   */
  async delete(key: string): Promise<void> {
    await this.client.delete(key);
  }

  /**
   * Execute a function with cache-aside pattern.
   * Supports breakdown protection via Redis SET NX PX mutex.
   */
  async getOrSet<T>(
    key: string,
    fn: () => Promise<T>,
    ttlSeconds: number,
    protectBreakdown = true
  ): Promise<T> {
    const cached = await this.client.get<T>(key);
    if (cached !== null) return cached;

    if (protectBreakdown) {
      return this.mutex.withLock(key, async () => {
        const cachedAfterLock = await this.client.get<T>(key);
        if (cachedAfterLock !== null) return cachedAfterLock;
        const result = await fn();
        await this.client.set(key, result, ttlSeconds * 1000);
        return result;
      });
    }

    const result = await fn();
    await this.client.set(key, result, ttlSeconds * 1000);
    return result;
  }
}

// ─── CacheMiddleware (legacy, kept for backward compatibility) ────────────────

export class CacheMiddleware implements Middleware {
  readonly order = 40;
  readonly name = "CacheMiddleware";
  readonly tags = ["integration", "cache"];

  private readonly mutex = new CacheMutex();

  constructor(private readonly cache: CacheClient) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const fn = ctx.attributes.get("__toolFn__") as ((...args: unknown[]) => unknown) | undefined;
    if (!fn) return next();

    const cacheMeta = Reflect.getMetadata(CACHE_META_KEY, fn) as
      | ({ type: "cacheable" } & CacheableOptions)
      | ({ type: "evict" } & CacheEvictOptions)
      | ({ type: "put" } & CachePutOptions)
      | undefined;

    if (!cacheMeta) return next();

    if (cacheMeta.type === "cacheable") {
      return this._handleCacheable(ctx, next, cacheMeta);
    } else if (cacheMeta.type === "evict") {
      const result = await next();
      await this._handleEvict(ctx, cacheMeta);
      return result;
    } else if (cacheMeta.type === "put") {
      const result = await next();
      const cacheKey = interpolateKey(cacheMeta.key, ctx.args);
      await this.cache.set(cacheKey, result, cacheMeta.ttl * 1000);
      return result;
    }

    return next();
  }

  private async _handleCacheable(
    ctx: ToolContext,
    next: () => Promise<unknown>,
    options: CacheableOptions
  ): Promise<unknown> {
    const cacheKey = interpolateKey(options.key, ctx.args);
    const cached = await this.cache.get(cacheKey);
    if (cached !== null) {
      ctx.attributes.set("__cacheHit__", true);
      return cached;
    }

    const protectBreakdown = options.protectBreakdown !== false;
    if (protectBreakdown) {
      return this.mutex.withLock(cacheKey, async () => {
        const cachedAfterLock = await this.cache.get(cacheKey);
        if (cachedAfterLock !== null) return cachedAfterLock;
        const result = await next();
        await this.cache.set(cacheKey, result, options.ttl * 1000);
        return result;
      });
    }

    const result = await next();
    await this.cache.set(cacheKey, result, options.ttl * 1000);
    return result;
  }

  private async _handleEvict(ctx: ToolContext, options: CacheEvictOptions): Promise<void> {
    if (options.allEntries) {
      await this.cache.deletePattern(options.key);
      return;
    }
    const cacheKey = interpolateKey(options.key, ctx.args);
    await this.cache.delete(cacheKey);
  }
}

// ─── Cache-backed Rate Limiter Store ─────────────────────────────────────────

export class CacheBackedRateLimiterStore {
  constructor(private readonly cache: CacheClient) {}

  async checkSlidingWindow(key: string, limit: number, windowMs: number): Promise<boolean> {
    const windowKey = `${key}:${Math.floor(Date.now() / windowMs)}`;
    const count = await this.cache.increment(windowKey);
    return count <= limit;
  }

  async checkQuota(key: string, limit: number, periodMs: number): Promise<boolean> {
    const periodKey = `${key}:${Math.floor(Date.now() / periodMs)}`;
    const count = await this.cache.increment(periodKey);
    return count <= limit;
  }
}
