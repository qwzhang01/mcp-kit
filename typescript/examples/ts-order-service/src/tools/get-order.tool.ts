import "reflect-metadata";
import { z } from "zod";
import { Tool, Param, Inject } from "@mcp-kit/core";
import { OrderRepository, type Order } from "../repositories/order.repository.js";

/**
 * getOrder tool: retrieve a single order by ID.
 *
 * @param orderId - Order ID in format O followed by 10 digits (e.g. O1234567890)
 * @param repo    - Injected OrderRepository
 */
export async function getOrder(
  orderId: string,
  repo: OrderRepository
): Promise<Order | null> {
  return repo.findById(orderId);
}

// Apply decorators manually (bundler-compatible)
Param(z.string().regex(/^O\d{10}$/, "Order ID must be O followed by 10 digits"), {
  description: "Order ID (format: O followed by 10 digits, e.g. O1234567890)",
})(getOrder, undefined, 0);

// Register @Inject for repo parameter
const paramTypes: unknown[] = [];
paramTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", paramTypes, getOrder);
Inject()(getOrder, undefined, 1);

Tool({
  description: "Retrieve a single order by its ID",
  tags: ["orders"],
})(getOrder);
