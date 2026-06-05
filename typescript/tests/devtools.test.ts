/**
 * Tests for DevToolsManager and McpApplication DevTools integration.
 */
import "reflect-metadata";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";
import { McpApplication } from "../src/application.js";
import { DevToolsManager, NOOP_DEVTOOLS } from "../src/devtools.js";
import { McpTools, McpTool, McpParam } from "../src/class-decorators.js";

// ─── Fixture tool ─────────────────────────────────────────────────────────────

class PingTools {
  async ping(msg: string): Promise<string> {
    return `pong: ${msg}`;
  }
}
McpTools()(PingTools);
McpParam(z.string(), { description: "message" })(PingTools.prototype.ping, undefined, 0);
McpTool({ description: "Ping tool" })(PingTools.prototype.ping);

// ─── DevToolsManager unit tests ───────────────────────────────────────────────

describe("DevToolsManager", () => {
  it("isEnabled returns false when disabled", () => {
    const dt = new DevToolsManager({ enabled: false });
    expect(dt.isEnabled).toBe(false);
  });

  it("isEnabled returns true when enabled", () => {
    const dt = new DevToolsManager({ enabled: true });
    expect(dt.isEnabled).toBe(true);
  });

  it("NOOP_DEVTOOLS is disabled", () => {
    expect(NOOP_DEVTOOLS.isEnabled).toBe(false);
  });

  it("getSnapshot returns initial state", () => {
    const dt = new DevToolsManager({ enabled: true });
    dt.init("test-app", "1.0.0", ["ping"]);
    const snap = dt.getSnapshot();
    expect(snap.appName).toBe("test-app");
    expect(snap.appVersion).toBe("1.0.0");
    expect(snap.tools).toEqual(["ping"]);
    expect(snap.status).toBe("starting");
    expect(snap.metrics.totalCalls).toBe(0);
  });

  it("recordToolCall updates metrics", () => {
    const dt = new DevToolsManager({ enabled: true });
    dt.init("test-app", "1.0.0", ["ping"]);

    dt.recordToolCall({ toolName: "ping", durationMs: 10, success: true, timestamp: Date.now() });
    dt.recordToolCall({ toolName: "ping", durationMs: 20, success: true, timestamp: Date.now() });
    dt.recordToolCall({ toolName: "ping", durationMs: 5, success: false, timestamp: Date.now(), error: "oops" });

    const snap = dt.getSnapshot();
    expect(snap.metrics.totalCalls).toBe(3);
    expect(snap.metrics.successCalls).toBe(2);
    expect(snap.metrics.errorCalls).toBe(1);
    expect(snap.metrics.avgDurationMs).toBe(12); // (10+20+5)/3 = 11.67 → 12
  });

  it("recordToolCall keeps only last 50 recent calls", () => {
    const dt = new DevToolsManager({ enabled: true });
    dt.init("test-app", "1.0.0", []);

    for (let i = 0; i < 60; i++) {
      dt.recordToolCall({ toolName: "t", durationMs: 1, success: true, timestamp: Date.now() });
    }

    const snap = dt.getSnapshot();
    expect(snap.metrics.recentCalls.length).toBe(50);
    expect(snap.metrics.totalCalls).toBe(60);
  });

  it("emits 'toolCall' event on recordToolCall", () => {
    const dt = new DevToolsManager({ enabled: true });
    dt.init("test-app", "1.0.0", []);

    const handler = vi.fn();
    dt.on("toolCall", handler);

    dt.recordToolCall({ toolName: "ping", durationMs: 5, success: true, timestamp: Date.now() });
    expect(handler).toHaveBeenCalledOnce();
  });

  it("emits 'ready' event on notifyReady", () => {
    const dt = new DevToolsManager({ enabled: true, port: 0 });
    dt.init("test-app", "1.0.0", []);

    const handler = vi.fn();
    dt.on("ready", handler);
    dt.notifyReady();
    expect(handler).toHaveBeenCalledOnce();

    // Cleanup
    dt.notifyShutdown();
  });

  it("emits 'shutdown' event on notifyShutdown", () => {
    const dt = new DevToolsManager({ enabled: true, port: 0 });
    dt.init("test-app", "1.0.0", []);
    dt.notifyReady();

    const handler = vi.fn();
    dt.on("shutdown", handler);
    dt.notifyShutdown();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("status transitions correctly", () => {
    const dt = new DevToolsManager({ enabled: true, port: 0 });
    dt.init("test-app", "1.0.0", []);
    expect(dt.getSnapshot().status).toBe("starting");

    dt.notifyReady();
    expect(dt.getSnapshot().status).toBe("ready");

    dt.notifyShutdown();
    expect(dt.getSnapshot().status).toBe("shutting_down");
  });

  it("no-op when disabled: recordToolCall does nothing", () => {
    const dt = new DevToolsManager({ enabled: false });
    // Should not throw
    dt.recordToolCall({ toolName: "ping", durationMs: 5, success: true, timestamp: Date.now() });
    expect(dt.getSnapshot().metrics.totalCalls).toBe(0);
  });
});

// ─── McpApplication DevTools integration ─────────────────────────────────────

describe("McpApplication DevTools integration", () => {
  it("getDevTools returns NOOP when devTools not configured", () => {
    const app = new McpApplication("test");
    expect(app.getDevTools().isEnabled).toBe(false);
  });

  it("getDevTools returns enabled manager when devTools: true", () => {
    const app = new McpApplication("test", { devTools: true });
    expect(app.getDevTools().isEnabled).toBe(true);
  });

  it("getDevTools returns enabled manager when devTools: { enabled: true }", () => {
    const app = new McpApplication("test", { devTools: { enabled: true, port: 0 } });
    expect(app.getDevTools().isEnabled).toBe(true);
  });

  it("tool calls are tracked in DevTools metrics", async () => {
    const app = new McpApplication("test", { devTools: { enabled: true, port: 0 } });
    app.registerTools(PingTools);

    // Use _callTool directly so DevTools metrics are recorded
    await app._callTool("ping", { msg: "hello" });
    await app._callTool("ping", { msg: "world" });

    const snap = app.getDevTools().getSnapshot();
    expect(snap.metrics.totalCalls).toBe(2);
    expect(snap.metrics.successCalls).toBe(2);
    expect(snap.metrics.errorCalls).toBe(0);
  });

  it("failed tool calls are tracked as errors", async () => {
    const app = new McpApplication("test", { devTools: { enabled: true, port: 0 } });
    app.registerTools(PingTools);

    // Pass invalid args to trigger validation error
    try {
      await app._callTool("ping", {}); // missing required 'msg'
    } catch {
      // expected
    }

    const snap = app.getDevTools().getSnapshot();
    expect(snap.metrics.totalCalls).toBe(1);
    expect(snap.metrics.errorCalls).toBe(1);
  });

  it("DevTools emits toolCall event on each invocation", async () => {
    const app = new McpApplication("test", { devTools: { enabled: true, port: 0 } });
    app.registerTools(PingTools);

    const handler = vi.fn();
    app.getDevTools().on("toolCall", handler);

    await app._callTool("ping", { msg: "test" });

    expect(handler).toHaveBeenCalledOnce();
    const metric = handler.mock.calls[0]?.[0] as { toolName: string; success: boolean };
    expect(metric.toolName).toBe("ping");
    expect(metric.success).toBe(true);
  });
});
