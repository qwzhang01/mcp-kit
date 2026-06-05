import "reflect-metadata";
import { describe, it, expect, beforeEach } from "vitest";
import { McpApplication, McpTestContext, ErrorCodes } from "@mcp-kit/core";
import { OrderRepository } from "../src/repositories/order.repository.js";
import { getOrder } from "../src/tools/get-order.tool.js";

describe("getOrder tool", () => {
  let app: McpApplication;
  let ctx: McpTestContext;

  beforeEach(() => {
    app = new McpApplication("test");
    app.register(OrderRepository);
    app.registerTool(getOrder);
    ctx = McpTestContext.withApp(app);
  });

  it("returns order for valid ID", async () => {
    const result = await ctx.callTool("get_order", { orderId: "O1234567890" }) as {
      id: string;
      status: string;
    };
    expect(result.id).toBe("O1234567890");
    expect(result.status).toBe("PAID");
  });

  it("returns null for non-existent order", async () => {
    const result = await ctx.callTool("get_order", { orderId: "O0000000000" });
    expect(result).toBeNull();
  });

  it("rejects invalid orderId format", async () => {
    await expect(
      ctx.callTool("get_order", { orderId: "INVALID" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("rejects orderId without O prefix", async () => {
    await expect(
      ctx.callTool("get_order", { orderId: "1234567890" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("rejects orderId with wrong length", async () => {
    await expect(
      ctx.callTool("get_order", { orderId: "O123" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("uses mock repository", async () => {
    const mockRepo = new OrderRepository();
    mockRepo.save({
      id: "O9999999999",
      customerId: "C999",
      status: "PAID",
      amount: 1.0,
      createdAt: "2024-01-01T00:00:00Z",
    });

    ctx.mock(OrderRepository, mockRepo);
    const result = await ctx.callTool("get_order", { orderId: "O9999999999" }) as {
      id: string;
    };
    expect(result.id).toBe("O9999999999");
  });
});
