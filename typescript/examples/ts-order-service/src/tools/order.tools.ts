import "reflect-metadata";
import { z } from "zod";
import { McpTools, McpTool, McpParam, McpInject } from "@mcp-kit/core";
import {
  OrderRepository,
  type Order,
  type OrderStatus,
} from "../repositories/order.repository.js";

/**
 * OrderTools — class-based MCP tool container.
 *
 * Demonstrates the @McpTools / @McpTool / @McpParam / @McpInject class decorator API.
 * Register with: app.registerTools(OrderTools)
 *
 * This is the class-decorator equivalent of the individual function tools
 * in get-order.tool.ts and list-orders.tool.ts.
 */
export class OrderTools {
  /**
   * Retrieve a single order by its ID.
   */
  async getOrder(
    orderId: string,
    repo: OrderRepository
  ): Promise<Order | null> {
    return repo.findById(orderId);
  }

  /**
   * List orders, optionally filtered by status.
   */
  async listOrders(
    status: OrderStatus | undefined,
    repo: OrderRepository
  ): Promise<Order[]> {
    return repo.findAll(status);
  }
}

// ─── Apply decorators manually (bundler-compatible) ───────────────────────────

// @McpTools()
McpTools()(OrderTools);

// getOrder: @McpParam + @McpInject + @McpTool
McpParam(
  z.string().regex(/^O\d{10}$/, "Order ID must be O followed by 10 digits"),
  { description: "Order ID (format: O followed by 10 digits, e.g. O1234567890)" }
)(OrderTools.prototype.getOrder, undefined, 0);

const getOrderParamTypes: unknown[] = [];
getOrderParamTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", getOrderParamTypes, OrderTools.prototype.getOrder);
McpInject()(OrderTools.prototype.getOrder, undefined, 1);

McpTool({
  description: "Retrieve a single order by its ID",
  tags: ["orders"],
})(OrderTools.prototype.getOrder);

// listOrders: @McpParam + @McpInject + @McpTool
McpParam(
  z.enum(["PAID", "PENDING", "CANCELLED"]).optional(),
  { description: "Filter by order status (optional)" }
)(OrderTools.prototype.listOrders, undefined, 0);

const listOrdersParamTypes: unknown[] = [];
listOrdersParamTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", listOrdersParamTypes, OrderTools.prototype.listOrders);
McpInject()(OrderTools.prototype.listOrders, undefined, 1);

McpTool({
  description: "List orders, optionally filtered by status",
  tags: ["orders"],
})(OrderTools.prototype.listOrders);
