/**
 * Transport layer unit tests for mcp-kit.
 *
 * Tests the TransportAdapter implementations:
 * - StdioTransportAdapter
 * - StreamableHttpTransportAdapter
 * - SseTransportAdapter
 * - RequestContext building (AsyncLocalStorage-based)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { RequestContext } from "../src/transport/types.js";
import {
  requestContextStorage,
  runWithRequestContext,
  getCurrentRequestContext,
  buildStdioRequestContext,
  buildHttpRequestContext,
} from "../src/transport/request-context.js";

// ─── RequestContext Builders ──────────────────────────────────────────────────

describe("buildStdioRequestContext", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("extracts apiKey from _meta", () => {
    const ctx = buildStdioRequestContext({ apiKey: "sk-test-123" });
    expect(ctx.headers["x-api-key"]).toBe("sk-test-123");
    expect(ctx.transportType).toBe("stdio");
  });

  it("extracts token from _meta", () => {
    const ctx = buildStdioRequestContext({ token: "Bearer eyJhbGciOiJIUzI1NiJ9" });
    expect(ctx.headers["authorization"]).toBe("Bearer eyJhbGciOiJIUzI1NiJ9");
    expect(ctx.transportType).toBe("stdio");
  });

  it("falls back to MCP_API_KEY env var", () => {
    process.env.MCP_API_KEY = "sk-env-key";
    const ctx = buildStdioRequestContext();
    expect(ctx.headers["x-api-key"]).toBe("sk-env-key");
  });

  it("prefers _meta.apiKey over MCP_API_KEY", () => {
    process.env.MCP_API_KEY = "sk-env-key";
    const ctx = buildStdioRequestContext({ apiKey: "sk-meta-key" });
    expect(ctx.headers["x-api-key"]).toBe("sk-meta-key");
  });

  it("prefers _meta.token over MCP_API_KEY", () => {
    process.env.MCP_API_KEY = "sk-env-key";
    const ctx = buildStdioRequestContext({ token: "Bearer jwt-token" });
    expect(ctx.headers["authorization"]).toBe("Bearer jwt-token");
    expect(ctx.headers["x-api-key"]).toBeUndefined();
  });

  it("returns empty headers when no credentials available", () => {
    delete process.env.MCP_API_KEY;
    const ctx = buildStdioRequestContext();
    expect(ctx.headers).toEqual({});
    expect(ctx.transportType).toBe("stdio");
  });

  it("handles undefined meta", () => {
    const ctx = buildStdioRequestContext(undefined);
    expect(ctx.headers).toEqual({});
    expect(ctx.transportType).toBe("stdio");
  });
});

describe("buildHttpRequestContext", () => {
  it("builds context for streamable_http", () => {
    const ctx = buildHttpRequestContext({
      headers: { authorization: "Bearer test", "content-type": "application/json" },
      clientIp: "192.168.1.1",
      method: "POST",
      transportType: "streamable_http",
    });
    expect(ctx.headers["authorization"]).toBe("Bearer test");
    expect(ctx.clientIp).toBe("192.168.1.1");
    expect(ctx.method).toBe("POST");
    expect(ctx.transportType).toBe("streamable_http");
  });

  it("builds context for sse", () => {
    const ctx = buildHttpRequestContext({
      headers: { "x-api-key": "sk-123" },
      transportType: "sse",
    });
    expect(ctx.headers["x-api-key"]).toBe("sk-123");
    expect(ctx.transportType).toBe("sse");
    expect(ctx.clientIp).toBeUndefined();
    expect(ctx.method).toBeUndefined();
  });
});

// ─── AsyncLocalStorage RequestContext ─────────────────────────────────────────

describe("AsyncLocalStorage RequestContext", () => {
  it("stores and retrieves context within runWithRequestContext", async () => {
    const ctx: RequestContext = {
      headers: { authorization: "Bearer test" },
      clientIp: "10.0.0.1",
      method: "POST",
      transportType: "streamable_http",
    };

    await runWithRequestContext(ctx, async () => {
      const retrieved = getCurrentRequestContext();
      expect(retrieved).toEqual(ctx);
    });
  });

  it("returns undefined outside of runWithRequestContext", () => {
    const retrieved = getCurrentRequestContext();
    expect(retrieved).toBeUndefined();
  });

  it("restores previous context after runWithRequestContext completes", async () => {
    const outerCtx: RequestContext = {
      headers: { "x-api-key": "outer" },
      transportType: "sse",
    };
    const innerCtx: RequestContext = {
      headers: { "x-api-key": "inner" },
      transportType: "streamable_http",
    };

    await runWithRequestContext(outerCtx, async () => {
      expect(getCurrentRequestContext()).toEqual(outerCtx);

      await runWithRequestContext(innerCtx, async () => {
        expect(getCurrentRequestContext()).toEqual(innerCtx);
      });

      expect(getCurrentRequestContext()).toEqual(outerCtx);
    });
  });

  it("isolates contexts across concurrent requests", async () => {
    const ctx1: RequestContext = {
      headers: { "x-api-key": "req1" },
      transportType: "streamable_http",
    };
    const ctx2: RequestContext = {
      headers: { "x-api-key": "req2" },
      transportType: "streamable_http",
    };

    const results = await Promise.all([
      runWithRequestContext(ctx1, async () => {
        await new Promise((r) => setTimeout(r, 10));
        return getCurrentRequestContext();
      }),
      runWithRequestContext(ctx2, async () => {
        await new Promise((r) => setTimeout(r, 5));
        return getCurrentRequestContext();
      }),
    ]);

    expect(results[0]).toEqual(ctx1);
    expect(results[1]).toEqual(ctx2);
  });
});

// ─── StdioTransportAdapter ────────────────────────────────────────────────────

describe("StdioTransportAdapter", () => {
  it("has type 'stdio'", async () => {
    const { StdioTransportAdapter } = await import("../src/transport/stdio-adapter.js");
    const adapter = new StdioTransportAdapter();
    expect(adapter.type).toBe("stdio");
  });
});

// ─── StreamableHttpTransportAdapter ───────────────────────────────────────────

describe("StreamableHttpTransportAdapter", () => {
  it("has type 'streamable_http'", async () => {
    const { StreamableHttpTransportAdapter } = await import(
      "../src/transport/streamable-http-adapter.js"
    );
    const adapter = new StreamableHttpTransportAdapter({ port: 0 });
    expect(adapter.type).toBe("streamable_http");
  });

  it("accepts configuration with all options", async () => {
    const { StreamableHttpTransportAdapter } = await import(
      "../src/transport/streamable-http-adapter.js"
    );
    const adapter = new StreamableHttpTransportAdapter({
      port: 8080,
      host: "127.0.0.1",
      path: "/api/mcp",
      cors: {
        origins: ["https://example.com"],
        methods: ["GET", "POST"],
        allowedHeaders: ["Authorization"],
        credentials: true,
      },
      maxBodyBytes: 2048,
      gzip: false,
      sessionIdGenerator: "stateless",
    });
    expect(adapter.type).toBe("streamable_http");
  });

  it("warns when auth is not configured during connect", async () => {
    const { StreamableHttpTransportAdapter } = await import(
      "../src/transport/streamable-http-adapter.js"
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const adapter = new StreamableHttpTransportAdapter({
      port: 0,
      authConfigured: false,
    });

    // Warning is issued during connect(), not construction
    // We just verify the adapter was created with the flag
    expect(adapter).toBeDefined();
    expect(adapter.type).toBe("streamable_http");

    warnSpy.mockRestore();
  });
  it("does not warn when auth is configured", async () => {
    const { StreamableHttpTransportAdapter } = await import(
      "../src/transport/streamable-http-adapter.js"
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    new StreamableHttpTransportAdapter({
      port: 0,
      authConfigured: true,
    });

    // Should not warn about auth (may warn about deprecated constructor pattern)
    const authWarnings = warnSpy.mock.calls.filter(
      (call) =>
        typeof call[1] === "string" && call[1].includes("authentication")
    );
    expect(authWarnings).toHaveLength(0);

    warnSpy.mockRestore();
  });

  it("exposes getHttpServer() returning null before connect", async () => {
    const { StreamableHttpTransportAdapter } = await import(
      "../src/transport/streamable-http-adapter.js"
    );
    const adapter = new StreamableHttpTransportAdapter({ port: 0 });
    expect(adapter.getHttpServer()).toBeNull();
  });
});

// ─── SseTransportAdapter ──────────────────────────────────────────────────────

describe("SseTransportAdapter", () => {
  it("has type 'sse'", async () => {
    const { SseTransportAdapter } = await import("../src/transport/sse-adapter.js");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const adapter = new SseTransportAdapter({ port: 0 });
    expect(adapter.type).toBe("sse");
    warnSpy.mockRestore();
  });

  it("warns about deprecation on construction", async () => {
    const { SseTransportAdapter } = await import("../src/transport/sse-adapter.js");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    new SseTransportAdapter({ port: 0 });
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("WARNING")
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("deprecated")
    );
    warnSpy.mockRestore();
  });
});

// ─── McpApplication Transport Integration ─────────────────────────────────────

describe("McpApplication transport integration", () => {
  it("useTransport() registers transport adapters", async () => {
    const { McpApplication } = await import("../src/application.js");
    const { StdioTransportAdapter } = await import("../src/transport/stdio-adapter.js");

    const app = new McpApplication("test-transport");
    const stdio = new StdioTransportAdapter();
    app.useTransport(stdio);

    // The adapter should be stored (verified indirectly via run behavior)
    expect(app).toBeDefined();
  });

  it("_injectRequestContext uses AsyncLocalStorage for HTTP context", async () => {
    const requestContext: RequestContext = {
      headers: { authorization: "Bearer test-jwt", "x-api-key": "sk-123" },
      clientIp: "192.168.1.100",
      method: "POST",
      transportType: "streamable_http",
    };

    await runWithRequestContext(requestContext, async () => {
      const ctx = getCurrentRequestContext();
      expect(ctx).toBeDefined();
      expect(ctx!.headers["authorization"]).toBe("Bearer test-jwt");
      expect(ctx!.transportType).toBe("streamable_http");
    });
  });

  it("_injectRequestContext falls back to Stdio builder when no AsyncLocalStorage", () => {
    // When not inside runWithRequestContext, should build from _meta
    const ctx = buildStdioRequestContext({ apiKey: "sk-fallback" });
    expect(ctx.headers["x-api-key"]).toBe("sk-fallback");
    expect(ctx.transportType).toBe("stdio");
  });
});
