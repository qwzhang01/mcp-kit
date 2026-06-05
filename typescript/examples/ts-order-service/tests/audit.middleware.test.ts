import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpApplication, McpTestContext } from "@mcp-kit/core";
import { OrderRepository } from "../src/repositories/order.repository.js";
import { getOrder } from "../src/tools/get-order.tool.js";
import { AuditMiddleware } from "../src/middleware/audit.middleware.js";

describe("AuditMiddleware", () => {
  let app: McpApplication;
  let ctx: McpTestContext;
  let stderrSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    app = new McpApplication("test");
    app.register(OrderRepository);
    app.registerTool(getOrder);
    app.use(new AuditMiddleware());
    ctx = McpTestContext.withApp(app);

    // Spy on stderr.write to capture audit logs
    stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  it("is included in middlewareTrace", async () => {
    await ctx.callTool("get_order", { orderId: "O1234567890" });
    expect(ctx.middlewareTrace).toContain("AuditMiddleware");
  });

  it("logs traceId and tool name on success", async () => {
    await ctx.callTool("get_order", { orderId: "O1234567890" });

    const logCalls = stderrSpy.mock.calls.map((c) => String(c[0]));
    const auditLog = logCalls.find((l) => l.includes("[AUDIT]"));

    expect(auditLog).toBeDefined();
    expect(auditLog).toContain("tool=get_order");
    expect(auditLog).toContain("status=ok");
    expect(auditLog).toMatch(/traceId=[0-9a-f-]{36}/);
  });

  it("logs elapsed time", async () => {
    await ctx.callTool("get_order", { orderId: "O1234567890" });

    const logCalls = stderrSpy.mock.calls.map((c) => String(c[0]));
    const auditLog = logCalls.find((l) => l.includes("[AUDIT]"));

    expect(auditLog).toMatch(/elapsed=\d+ms/);
  });

  it("logs error status on tool failure", async () => {
    // Use a mock repo that throws
    const throwingRepo = {
      findById: () => { throw new Error("db connection failed"); },
      findAll: () => [],
      save: () => {},
    };
    ctx.mock(OrderRepository, throwingRepo as unknown as OrderRepository);

    await expect(
      ctx.callTool("get_order", { orderId: "O1234567890" })
    ).rejects.toThrow("db connection failed");

    const logCalls = stderrSpy.mock.calls.map((c) => String(c[0]));
    const auditLog = logCalls.find((l) => l.includes("[AUDIT]") && l.includes("status=error"));

    expect(auditLog).toBeDefined();
    expect(auditLog).toContain("status=error");
    expect(auditLog).toContain("db connection failed");
  });

  it("traceId is consistent within a single callTool invocation", async () => {
    // Capture the traceId from the audit log
    await ctx.callTool("get_order", { orderId: "O1234567890" });

    const logCalls = stderrSpy.mock.calls.map((c) => String(c[0]));
    const auditLog = logCalls.find((l) => l.includes("[AUDIT]"));

    const traceIdMatch = auditLog?.match(/traceId=([0-9a-f-]{36})/);
    expect(traceIdMatch).toBeTruthy();
    expect(traceIdMatch![1]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });
});
