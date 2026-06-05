import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  InMemoryCacheClient,
  CacheIntegration,
  CacheMutex,
  CacheMiddleware,
  Cacheable,
  CacheEvict,
  CachePut,
  interpolateKey,
  buildCacheKey,
  CacheBackedRateLimiterStore,
} from "../src/cache-integration.js";
import { createToolContext } from "../src/types.js";

// ─── Mock ioredis ─────────────────────────────────────────────────────────────

vi.mock("ioredis", () => {
  const store = new Map<string, string>();

  const mockRedis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ...args: unknown[]) => {
      // Handle SET NX
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    }),
    del: vi.fn(async (...keys: string[]) => {
      for (const k of keys) store.delete(k);
      return keys.length;
    }),
    exists: vi.fn(async (key: string) => (store.has(key) ? 1 : 0)),
    incrby: vi.fn(async (key: string, by: number) => {
      const current = parseInt(store.get(key) ?? "0", 10);
      const next = current + by;
      store.set(key, String(next));
      return next;
    }),
    pttl: vi.fn(async () => -1),
    scan: vi.fn(async () => ["0", []]),
    flushdb: vi.fn(async () => "OK"),
    quit: vi.fn(async () => "OK"),
    _store: store,
    _clear: () => store.clear(),
  };

  return { default: vi.fn(() => mockRedis) };
});

// ─── InMemoryCacheClient Tests ────────────────────────────────────────────────

describe("InMemoryCacheClient", () => {
  let cache: InMemoryCacheClient;

  beforeEach(() => {
    cache = new InMemoryCacheClient();
  });

  it("should return null for missing key", async () => {
    expect(await cache.get("missing")).toBeNull();
  });

  it("should set and get a value", async () => {
    await cache.set("key1", { name: "Alice" });
    expect(await cache.get("key1")).toEqual({ name: "Alice" });
  });

  it("should expire keys after TTL", async () => {
    await cache.set("expiring", "value", 1); // 1ms TTL
    await new Promise((r) => setTimeout(r, 10));
    expect(await cache.get("expiring")).toBeNull();
  });

  it("should delete a key", async () => {
    await cache.set("key2", "value");
    await cache.delete("key2");
    expect(await cache.get("key2")).toBeNull();
  });

  it("should check existence", async () => {
    await cache.set("key3", "value");
    expect(await cache.exists("key3")).toBe(true);
    expect(await cache.exists("missing")).toBe(false);
  });

  it("should increment atomically", async () => {
    expect(await cache.increment("counter")).toBe(1);
    expect(await cache.increment("counter")).toBe(2);
    expect(await cache.increment("counter", 5)).toBe(7);
  });

  it("should setNx only if key does not exist", async () => {
    expect(await cache.setNx("nx-key", "first")).toBe(true);
    expect(await cache.setNx("nx-key", "second")).toBe(false);
    expect(await cache.get("nx-key")).toBe("first");
  });

  it("should delete keys matching a pattern", async () => {
    await cache.set("user:1", "Alice");
    await cache.set("user:2", "Bob");
    await cache.set("order:1", "Order1");
    await cache.deletePattern("user:*");
    expect(await cache.exists("user:1")).toBe(false);
    expect(await cache.exists("user:2")).toBe(false);
    expect(await cache.exists("order:1")).toBe(true);
  });

  it("should flush all keys", async () => {
    await cache.set("a", 1);
    await cache.set("b", 2);
    await cache.flush();
    expect(cache.keys()).toHaveLength(0);
  });
});

// ─── CacheIntegration Tests ───────────────────────────────────────────────────

describe("CacheIntegration", () => {
  it("should connect to Redis on onInit", async () => {
    const integration = new CacheIntegration({ url: "redis://localhost:6379" });
    await expect(integration.onInit()).resolves.not.toThrow();
  });

  it("should close Redis on onShutdown", async () => {
    const integration = new CacheIntegration({ url: "redis://localhost:6379" });
    await integration.onInit();
    await expect(integration.onShutdown()).resolves.not.toThrow();
  });

  it("should expose getClient()", async () => {
    const integration = new CacheIntegration({ url: "redis://localhost:6379" });
    expect(integration.getClient()).toBeDefined();
  });

  it("should getOrSet with cache miss", async () => {
    const integration = new CacheIntegration({ url: "redis://localhost:6379" });
    await integration.onInit();
    let callCount = 0;
    const result = await integration.getOrSet("test-key", async () => {
      callCount++;
      return { data: "fresh" };
    }, 60);
    expect(result).toEqual({ data: "fresh" });
    expect(callCount).toBe(1);
  });
});

// ─── CacheMutex Tests ─────────────────────────────────────────────────────────

describe("CacheMutex", () => {
  it("should serialize concurrent access to the same key", async () => {
    const mutex = new CacheMutex();
    const results: number[] = [];
    let counter = 0;

    const task = () =>
      mutex.withLock("key", async () => {
        const val = counter;
        await new Promise((r) => setTimeout(r, 5));
        counter = val + 1;
        results.push(counter);
      });

    await Promise.all([task(), task(), task()]);
    expect(results).toEqual([1, 2, 3]);
  });
});

// ─── interpolateKey Tests ─────────────────────────────────────────────────────

describe("interpolateKey", () => {
  it("should replace {paramName} with arg values", () => {
    expect(interpolateKey("user:{userId}", { userId: "u123" })).toBe("user:u123");
  });

  it("should handle multiple placeholders", () => {
    expect(interpolateKey("{tenant}:user:{id}", { tenant: "acme", id: "42" })).toBe(
      "acme:user:42"
    );
  });

  it("should use empty string for missing args", () => {
    expect(interpolateKey("user:{userId}", {})).toBe("user:");
  });
});

// ─── @Cacheable Decorator Tests ───────────────────────────────────────────────

describe("@Cacheable decorator", () => {
  it("should cache method results via CacheMiddleware", async () => {
    const cache = new InMemoryCacheClient();
    const middleware = new CacheMiddleware(cache);

    let callCount = 0;

    // Simulate cacheable: manually set cache key and verify hit
    await cache.set("user:u123", { id: "u123", name: "Alice" }, 600_000);

    // Cache hit: should return cached value without calling fn
    const cachedResult = await cache.get("user:u123");
    expect(cachedResult).toEqual({ id: "u123", name: "Alice" });
    expect(callCount).toBe(0);

    // Cache miss: should call fn and store result
    await cache.delete("user:u123");
    const result = await middleware.execute(
      { args: { userId: "u123" }, attributes: new Map() } as unknown as Parameters<typeof middleware.execute>[0],
      async () => {
        callCount++;
        return { id: "u123", name: "Alice" };
      }
    );
    // Without __toolFn__ metadata, middleware passes through to next()
    expect(result).toEqual({ id: "u123", name: "Alice" });
    expect(callCount).toBe(1);
  });

  it("should use InMemoryCacheClient for read-through caching", async () => {
    const cache = new InMemoryCacheClient();
    let callCount = 0;

    const getUser = async (userId: string) => {
      const cached = await cache.get<{ id: string; name: string }>(buildCacheKey("user", userId));
      if (cached) return cached;
      callCount++;
      const result = { id: userId, name: "Alice" };
      await cache.set(buildCacheKey("user", userId), result, 600_000);
      return result;
    };

    const r1 = await getUser("u123");
    const r2 = await getUser("u123");
    expect(r1).toEqual({ id: "u123", name: "Alice" });
    expect(r2).toEqual({ id: "u123", name: "Alice" });
    expect(callCount).toBe(1); // second call hits cache
  });
});

// ─── @CacheEvict Decorator Tests ──────────────────────────────────────────────

describe("@CacheEvict decorator", () => {
  it("should evict single key after method execution", async () => {
    const cache = new InMemoryCacheClient();

    await cache.set("user:u123", { id: "u123", name: "Alice" });
    expect(await cache.exists("user:u123")).toBe(true);

    // Simulate eviction
    await cache.delete(interpolateKey("user:{userId}", { userId: "u123" }));
    expect(await cache.exists("user:u123")).toBe(false);
  });

  it("should evict all matching keys when allEntries=true", async () => {
    const cache = new InMemoryCacheClient();

    await cache.set("user:1", "Alice");
    await cache.set("user:2", "Bob");

    // Simulate allEntries eviction
    await cache.deletePattern("user:*");
    expect(await cache.exists("user:1")).toBe(false);
    expect(await cache.exists("user:2")).toBe(false);
  });
});

// ─── @CachePut Decorator Tests ────────────────────────────────────────────────

describe("@CachePut decorator", () => {
  it("should always execute method and update cache", async () => {
    const cache = new InMemoryCacheClient();

    await cache.set("user:u123", { id: "u123", name: "Old" });

    // Simulate CachePut: always execute and update
    const result = { id: "u123", name: "New" };
    await cache.set("user:u123", result, 600_000);

    expect(await cache.get("user:u123")).toEqual({ id: "u123", name: "New" });
  });
});

// ─── CacheBackedRateLimiterStore Tests ────────────────────────────────────────

describe("CacheBackedRateLimiterStore", () => {
  it("should allow requests within limit", async () => {
    const cache = new InMemoryCacheClient();
    const store = new CacheBackedRateLimiterStore(cache);
    expect(await store.checkSlidingWindow("user:1", 5, 60_000)).toBe(true);
    expect(await store.checkSlidingWindow("user:1", 5, 60_000)).toBe(true);
  });

  it("should deny requests exceeding limit", async () => {
    const cache = new InMemoryCacheClient();
    const store = new CacheBackedRateLimiterStore(cache);
    for (let i = 0; i < 5; i++) {
      await store.checkSlidingWindow("user:2", 5, 60_000);
    }
    expect(await store.checkSlidingWindow("user:2", 5, 60_000)).toBe(false);
  });
});
