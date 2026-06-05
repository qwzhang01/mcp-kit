import "reflect-metadata";
import { z } from "zod";
import { Tool, Param, Inject } from "@mcp-kit/core";
import {
  OrderRepository,
  type Order,
  type OrderStatus,
} from "../repositories/order.repository.js";

/**
 * listOrders tool: list orders, optionally filtered by status.
 */
export async function listOrders(
  status: OrderStatus | undefined,
  repo: OrderRepository
): Promise<Order[]> {
  return repo.findAll(status);
}

// Apply decorators manually
Param(
  z.enum(["PAID", "PENDING", "CANCELLED"]).optional(),
  { description: "Filter by order status (optional)" }
)(listOrders, undefined, 0);

const paramTypes: unknown[] = [];
paramTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", paramTypes, listOrders);
Inject()(listOrders, undefined, 1);

Tool({
  description: "List orders, optionally filtered by status",
  tags: ["orders"],
})(listOrders);
