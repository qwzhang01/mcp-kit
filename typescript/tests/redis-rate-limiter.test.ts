import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Mock dynamicRequire to return our mock ioredis ───────────────────────────

const mockEval = vi.fn();
const mockDel = vi.fn();
const mockPing = vi.fn().mockResolvedValue("PONG");
const mockQuit = vi.fn().mockResolvedValue("OK");

const mockRedisInstance = {
  eval: mockEval,
  del: mockDel,
  ping: mockPing,
  quit: mockQuit,
};

const MockIORedis = vi.fn(() => mockRedisInstance);

vi.mock("../src/utils/dynamic-require.js", () => ({
  dynamicRequire: vi.fn(async (packageName: string) => {
    if (packageName === "ioredis") {
      // dynamicRequire returns the module, and RedisRateLimiterStore does `.default`
      return { default: MockIORedis };
    }
    throw new Error(`[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. Please install it: npm install ${packageName}`);
  }),
}));

// ─── RedisRateLimiterStore Tests ──────────────────────────────────────────────

describe("RedisRateLimiterStore", () => {
  let RedisRateLimiterStore: typeof import("../src/integrations/rate-limit/redis-rate-limiter-store.js").RedisRateLimiterStore;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockPing.mockResolvedValue("PONG");
    mockQuit.mockResolvedValue("OK");
    mockEval.mockResolvedValue([1, 60000]);
    mockDel.mockResolvedValue(1);

    const mod = await import("../src/integrations/rate-limit/redis-rate-limiter-store.js");
    RedisRateLimiterStore = mod.RedisRateLimiterStore;
  });

  describe("constructor", () => {
    it("should accept url and keyPrefix options", () => {
      const store = new RedisRateLimiterStore({
        url: "redis://localhost:6379",
        keyPrefix: "mcpkit:rl:",
      });
      expect(store).toBeDefined();
    });

    it("should use default values", () => {
      const store = new RedisRateLimiterStore();
      expect(store).toBeDefined();
    });
  });

  describe("connect()", () => {
    it("should connect to Redis and ping", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      expect(MockIORedis).toHaveBeenCalledWith({
        url: "redis://localhost:6379",
        keyPrefix: "rl:",
      });
      expect(mockPing).toHaveBeenCalled();
    });

    it("should throw on ping failure", async () => {
      mockPing.mockRejectedValueOnce(new Error("Connection refused"));
      const store = new RedisRateLimiterStore({ url: "redis://bad-host:6379" });
      await expect(store.connect()).rejects.toThrow(/Failed to connect to Redis/);
    });
  });

  describe("increment()", () => {
    it("should use fixed window Lua script for token_bucket algorithm", async () => {
      mockEval.mockResolvedValueOnce([1, 60000]);

      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      const result = await store.increment("user:123", "token_bucket", 100, 60_000);

      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(99);
      expect(mockEval).toHaveBeenCalled();
    });

    it("should use sliding window Lua script for sliding_window algorithm", async () => {
      mockEval.mockResolvedValueOnce([5, 60000]);

      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      const result = await store.increment("user:123", "sliding_window", 10, 60_000);

      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(5);
    });

    it("should return not allowed when count exceeds max", async () => {
      mockEval.mockResolvedValueOnce([101, 5000]);

      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      const result = await store.increment("user:123", "fixed_window", 100, 60_000);

      expect(result.allowed).toBe(false);
      expect(result.remaining).toBe(0);
      expect(result.retryAfterMs).toBeGreaterThan(0);
    });

    it("should throw if not connected", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await expect(store.increment("key", "fixed_window", 100, 60_000)).rejects.toThrow(
        /not connected/,
      );
    });
  });

  describe("reset()", () => {
    it("should delete the key for sliding_window algorithm", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      await store.reset("user:123", "sliding_window", 60_000);

      expect(mockDel).toHaveBeenCalledWith("user:123");
    });

    it("should delete the key with windowStart suffix for fixed_window", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      await store.reset("user:123", "fixed_window", 60_000);

      // Key should have windowStart suffix
      expect(mockDel).toHaveBeenCalled();
      const deletedKey = mockDel.mock.calls[0][0];
      expect(deletedKey).toMatch(/user:123:\d+/);
    });
  });

  describe("checkQuota()", () => {
    it("should throw if not connected", () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      expect(() => store.checkQuota("key", 100, 60_000)).toThrow(/not connected/);
    });

    it("should return true optimistically when connected", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      expect(store.checkQuota("key", 100, 60_000)).toBe(true);
    });
  });

  describe("close()", () => {
    it("should close the Redis connection", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.connect();
      await store.close();
      expect(mockQuit).toHaveBeenCalled();
    });

    it("should be a no-op if not connected", async () => {
      const store = new RedisRateLimiterStore({ url: "redis://localhost:6379" });
      await store.close(); // Should not throw
    });
  });
});
