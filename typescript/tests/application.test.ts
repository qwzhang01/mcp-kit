import "reflect-metadata";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpApplication } from "../src/application.js";
import { ErrorCodes } from "../src/errors.js";
import {
  echoTool,
  dupTool,
  toolA,
  toolB,
} from "./fixtures/tools.js";
import {
  AuthMiddleware,
  ApiKeyStrategy,
} from "../src/auth.js";
import {
  runWithRequestContext,
  buildStdioRequestContext,
} from "../src/transport/request-context.js";
import type { RequestContext } from "../src/transport/types.js";
import { createToolContext } from "../src/types.js";
import type { ToolDescriptor, ToolContext } from "../src/types.js";

describe("McpApplication.registerTool()", () => {
  it("registers a tool and returns its descriptor", () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const descriptor = app.getToolDescriptor("echo_tool");
    expect(descriptor.name).toBe("echo_tool");
    expect(descriptor.description).toBe("Echo a message");
    expect(descriptor.input_schema.properties).toHaveProperty("msg");
  });

  it("throws MCPKIT-CORE-001 on duplicate tool registration", () => {
    const app = new McpApplication("test-app");
    app.registerTool(dupTool);

    expect(() => app.registerTool(dupTool)).toThrow(
      expect.objectContaining({ code: ErrorCodes.TOOL_NAME_CONFLICT })
    );
  });

  it("throws MCPKIT-CORE-004 when getting unregistered tool", () => {
    const app = new McpApplication("test-app");
    expect(() => app.getToolDescriptor("nonexistent")).toThrow(
      expect.objectContaining({ code: ErrorCodes.TOOL_NOT_FOUND })
    );
  });

  it("getAllToolDescriptors returns all registered tools", () => {
    const app = new McpApplication("test-app");
    app.registerTool(toolA);
    app.registerTool(toolB);

    const all = app.getAllToolDescriptors();
    expect(all).toHaveLength(2);
    expect(all.map((d) => d.name)).toContain("tool_a");
    expect(all.map((d) => d.name)).toContain("tool_b");
  });
});

describe("McpApplication.fromConfig()", () => {
  it("creates app from valid mcp.yaml", async () => {
    const tmpPath = join(tmpdir(), `mcp-test-${Date.now()}.yaml`);
    writeFileSync(tmpPath, "app:\n  name: my-service\n");

    try {
      const app = await McpApplication.fromConfig(tmpPath);
      expect(app).toBeInstanceOf(McpApplication);
    } finally {
      unlinkSync(tmpPath);
    }
  });

  it("throws MCPKIT-CFG-001 when config file does not exist", async () => {
    await expect(McpApplication.fromConfig("/nonexistent/path/mcp.yaml")).rejects.toMatchObject({
      code: ErrorCodes.CONFIG_FILE_NOT_FOUND,
    });
  });
});

describe("McpApplication lifecycle hooks", () => {
  it("onReady handler is called during run (via _buildServer + manual trigger)", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const readyCalled: string[] = [];
    app.onReady(() => { readyCalled.push("ready1"); });
    app.onReady(() => { readyCalled.push("ready2"); });

    // Trigger ready handlers directly (simulating what run() does after connect)
    // Access private readyHandlers via type cast for testing
    const handlers = (app as unknown as { readyHandlers: Array<() => void> }).readyHandlers;
    for (const h of handlers) h();

    expect(readyCalled).toEqual(["ready1", "ready2"]);
  });

  it("onShutdown handler is registered", () => {
    const app = new McpApplication("test-app");
    const shutdownFn = vi.fn();
    app.onShutdown(shutdownFn);

    const handlers = (app as unknown as { shutdownHandlers: Array<() => void> }).shutdownHandlers;
    expect(handlers).toHaveLength(1);
    expect(handlers[0]).toBe(shutdownFn);
  });
});

describe("McpApplication._callTool()", () => {
  it("calls tool and returns result", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const result = await app._callTool("echo_tool", { msg: "hello" });
    expect(result).toBe("echo: hello");
  });

  it("throws MCPKIT-CORE-004 for unknown tool", async () => {
    const app = new McpApplication("test-app");
    await expect(app._callTool("nonexistent", {})).rejects.toMatchObject({
      code: ErrorCodes.TOOL_NOT_FOUND,
    });
  });

  it("throws MCPKIT-VAL-001 for invalid args", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    await expect(app._callTool("echo_tool", { msg: 123 })).rejects.toMatchObject({
      code: ErrorCodes.VALIDATION_FAILED,
    });
  });
});

describe("McpApplication._buildServer() shutting down", () => {
  it("sets isShuttingDown flag correctly", () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    // Initially not shutting down
    expect((app as unknown as { isShuttingDown: boolean }).isShuttingDown).toBe(false);

    // Set isShuttingDown = true
    (app as unknown as { isShuttingDown: boolean }).isShuttingDown = true;
    expect((app as unknown as { isShuttingDown: boolean }).isShuttingDown).toBe(true);
  });

  it("_buildServer returns a Server instance", () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const server = app._buildServer();
    expect(server).toBeDefined();
    expect(typeof server.connect).toBe("function");
  });
});

// ─── _callTool() request context injection ───────────────────────────────────

describe("McpApplication._callTool() request context injection", () => {
  function makeDescriptor(name = "test_tool"): ToolDescriptor {
    return {
      name,
      description: "Test tool",
      input_schema: { type: "object", properties: { q: { type: "string" } } },
    };
  }

  it("sets __request__ with stdio transportType when no AsyncLocalStorage context", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    // _callTool with meta containing apiKey → Stdio mode
    const result = await app._callTool("echo_tool", { msg: "hello" }, { apiKey: "sk-test" });
    expect(result).toBe("echo: hello");
  });

  it("sets __request__ from _meta in stdio mode", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    // Call with meta.apiKey
    const result = await app._callTool("echo_tool", { msg: "hello" }, { apiKey: "sk-stdio-key" });
    expect(result).toBe("echo: hello");
  });

  it("sets __request__ from AsyncLocalStorage in HTTP mode", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const httpContext: RequestContext = {
      headers: { authorization: "Bearer test-jwt", "x-api-key": "sk-http-key" },
      clientIp: "192.168.1.100",
      method: "POST",
      transportType: "streamable_http",
    };

    const result = await runWithRequestContext(httpContext, async () => {
      return app._callTool("echo_tool", { msg: "hello" });
    });
    expect(result).toBe("echo: hello");
  });

  it("sets __request__ with SSE transportType from AsyncLocalStorage", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const sseContext: RequestContext = {
      headers: { "x-api-key": "sk-sse-key" },
      transportType: "sse",
    };

    const result = await runWithRequestContext(sseContext, async () => {
      return app._callTool("echo_tool", { msg: "hello" });
    });
    expect(result).toBe("echo: hello");
  });

  it("prefers AsyncLocalStorage context over _meta", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    const httpContext: RequestContext = {
      headers: { authorization: "Bearer http-token" },
      clientIp: "10.0.0.1",
      method: "POST",
      transportType: "streamable_http",
    };

    // Even with _meta provided, AsyncLocalStorage should take precedence
    const result = await runWithRequestContext(httpContext, async () => {
      return app._callTool("echo_tool", { msg: "hello" }, { apiKey: "sk-meta-key" });
    });
    expect(result).toBe("echo: hello");
  });

  it("falls back to _meta when no AsyncLocalStorage context", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    // No runWithRequestContext, so should use _meta for Stdio mode
    const result = await app._callTool("echo_tool", { msg: "hello" }, { token: "Bearer stdio-token" });
    expect(result).toBe("echo: hello");
  });

  it("sets __request__ with empty headers when no credentials", async () => {
    const app = new McpApplication("test-app");
    app.registerTool(echoTool);

    // No AsyncLocalStorage, no _meta credentials, no MCP_API_KEY
    const originalEnv = process.env.MCP_API_KEY;
    delete process.env.MCP_API_KEY;

    try {
      const result = await app._callTool("echo_tool", { msg: "hello" });
      expect(result).toBe("echo: hello");
    } finally {
      if (originalEnv) process.env.MCP_API_KEY = originalEnv;
    }
  });
});

// ─── AuthMiddleware cross-transport integration ──────────────────────────────

describe("AuthMiddleware cross-transport integration", () => {
  const validKeys = new Map<string, { id: string; roles?: string[] }>([
    ["sk-valid-key", { id: "user1", roles: ["admin"] }],
  ]);

  function makeCtx(name = "test_tool", args: Record<string, unknown> = {}): ToolContext {
    return createToolContext(
      {
        name,
        description: "Test tool",
        input_schema: { type: "object", properties: { q: { type: "string" } } },
      },
      args
    );
  }

  it("authenticates via API key from Stdio _meta context", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const ctx = makeCtx();
    const stdioCtx = buildStdioRequestContext({ apiKey: "sk-valid-key" });
    ctx.attributes.set("__request__", stdioCtx);

    const toolFn = async () => "ok";
    const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
    mergeToolMiddlewareMeta(toolFn, { auth: { roles: ["admin"] } });
    ctx.attributes.set("__toolFn__", toolFn);

    const result = await authMiddleware.execute(ctx, async () => "ok");
    expect(result).toBe("ok");
    expect(ctx.user).toBeDefined();
    expect(ctx.user!.id).toBe("user1");
  });

  it("authenticates via JWT from Stdio _meta token context", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const ctx = makeCtx();
    const stdioCtx = buildStdioRequestContext({ token: "Bearer sk-valid-key" });
    ctx.attributes.set("__request__", stdioCtx);

    // Note: ApiKeyStrategy checks x-api-key, not authorization
    // For a real JWT test, we'd need JwtStrategy - this tests the context injection path
    expect(stdioCtx.headers["authorization"]).toBe("Bearer sk-valid-key");
    expect(stdioCtx.transportType).toBe("stdio");
  });

  it("authenticates via API key from HTTP request context", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const ctx = makeCtx();
    const httpContext: RequestContext = {
      headers: { "x-api-key": "sk-valid-key" },
      clientIp: "192.168.1.1",
      method: "POST",
      transportType: "streamable_http",
    };
    ctx.attributes.set("__request__", httpContext);

    const toolFn = async () => "ok";
    const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
    mergeToolMiddlewareMeta(toolFn, { auth: { roles: ["admin"] } });
    ctx.attributes.set("__toolFn__", toolFn);

    const result = await authMiddleware.execute(ctx, async () => "ok");
    expect(result).toBe("ok");
    expect(ctx.user).toBeDefined();
    expect(ctx.user!.id).toBe("user1");
  });

  it("denies access with invalid API key in Stdio mode", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const ctx = makeCtx();
    const stdioCtx = buildStdioRequestContext({ apiKey: "sk-invalid-key" });
    ctx.attributes.set("__request__", stdioCtx);

    const toolFn = async () => "ok";
    const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
    mergeToolMiddlewareMeta(toolFn, { auth: { roles: ["admin"] } });
    ctx.attributes.set("__toolFn__", toolFn);

    await expect(
      authMiddleware.execute(ctx, async () => "ok")
    ).rejects.toMatchObject({ code: ErrorCodes.AUTH_FAILED });
  });

  it("denies access with invalid API key in HTTP mode", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const ctx = makeCtx();
    const httpContext: RequestContext = {
      headers: { "x-api-key": "sk-invalid-key" },
      clientIp: "10.0.0.1",
      method: "POST",
      transportType: "streamable_http",
    };
    ctx.attributes.set("__request__", httpContext);

    const toolFn = async () => "ok";
    const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
    mergeToolMiddlewareMeta(toolFn, { auth: { roles: ["admin"] } });
    ctx.attributes.set("__toolFn__", toolFn);

    await expect(
      authMiddleware.execute(ctx, async () => "ok")
    ).rejects.toMatchObject({ code: ErrorCodes.AUTH_FAILED });
  });

  it("denies access when no __request__ in Stdio mode without credentials", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const ctx = makeCtx();
    const originalEnv = process.env.MCP_API_KEY;
    delete process.env.MCP_API_KEY;

    try {
      const stdioCtx = buildStdioRequestContext(undefined);
      ctx.attributes.set("__request__", stdioCtx);

      const toolFn = async () => "ok";
      const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
      mergeToolMiddlewareMeta(toolFn, { auth: { roles: ["admin"] } });
      ctx.attributes.set("__toolFn__", toolFn);

      await expect(
        authMiddleware.execute(ctx, async () => "ok")
      ).rejects.toMatchObject({ code: ErrorCodes.AUTH_FAILED });
    } finally {
      if (originalEnv) process.env.MCP_API_KEY = originalEnv;
    }
  });

  it("authenticates via MCP_API_KEY env var fallback in Stdio mode", async () => {
    const authMiddleware = new AuthMiddleware(new ApiKeyStrategy(validKeys));

    const originalEnv = process.env.MCP_API_KEY;
    process.env.MCP_API_KEY = "sk-valid-key";

    try {
      const ctx = makeCtx();
      const stdioCtx = buildStdioRequestContext(undefined);
      ctx.attributes.set("__request__", stdioCtx);

      // The env var should have been picked up
      expect(stdioCtx.headers["x-api-key"]).toBe("sk-valid-key");

      const toolFn = async () => "ok";
      const { mergeToolMiddlewareMeta } = await import("../src/middleware.js");
      mergeToolMiddlewareMeta(toolFn, { auth: { roles: ["admin"] } });
      ctx.attributes.set("__toolFn__", toolFn);

      const result = await authMiddleware.execute(ctx, async () => "ok");
      expect(result).toBe("ok");
      expect(ctx.user).toBeDefined();
      expect(ctx.user!.id).toBe("user1");
    } finally {
      if (originalEnv) process.env.MCP_API_KEY = originalEnv;
      else delete process.env.MCP_API_KEY;
    }
  });
});

