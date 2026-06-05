import "reflect-metadata";
import { describe, it, expect, beforeEach } from "vitest";
import { McpApplication, McpTestContext, ErrorCodes } from "@mcp-kit/core";
import { OrderRepository } from "../src/repositories/order.repository.js";
import { listOrders } from "../src/tools/list-orders.tool.js";

describe("listOrders tool", () => {
  let app: McpApplication;
  let ctx: McpTestContext;

  beforeEach(() => {
    app = new McpApplication("test");
    app.register(OrderRepository);
    app.registerTool(listOrders);
    ctx = McpTestContext.withApp(app);
  });

  it("returns all orders when no status filter", async () => {
    const result = await ctx.callTool("list_orders", {}) as Array<{ id: string }>;
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
  });

  it("filters by PAID status", async () => {
    const result = await ctx.callTool("list_orders", { status: "PAID" }) as Array<{
      status: string;
    }>;
    expect(result.every((o) => o.status === "PAID")).toBe(true);
    expect(result.length).toBeGreaterThan(0);
  });

  it("filters by PENDING status", async () => {
    const result = await ctx.callTool("list_orders", { status: "PENDING" }) as Array<{
      status: string;
    }>;
    expect(result.every((o) => o.status === "PENDING")).toBe(true);
  });

  it("filters by CANCELLED status", async () => {
    const result = await ctx.callTool("list_orders", { status: "CANCELLED" }) as Array<{
      status: string;
    }>;
    expect(result.every((o) => o.status === "CANCELLED")).toBe(true);
  });

  it("rejects invalid status enum value", async () => {
    await expect(
      ctx.callTool("list_orders", { status: "SHIPPED" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("returns empty array when no orders match filter", async () => {
    // Use a mock repo that returns empty array
    const emptyRepo = {
      findById: () => null,
      findAll: () => [],
      save: () => {},
    };
    const emptyCtx = McpTestContext.withApp(app);
    emptyCtx.mock(OrderRepository, emptyRepo as unknown as OrderRepository);

    const result = await emptyCtx.callTool("list_orders", { status: "PAID" }) as unknown[];
    expect(result).toEqual([]);
  });
});
