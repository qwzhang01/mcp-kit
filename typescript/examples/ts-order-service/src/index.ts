/**
 * ts-order-service: Enterprise-grade mcp-kit example
 *
 * Demonstrates:
 * - Dependency injection (@Inject)
 * - Multiple tools
 * - Custom middleware (AuditMiddleware)
 * - McpApplication lifecycle hooks
 */
import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { OrderRepository } from "./repositories/order.repository.js";
import { getOrder } from "./tools/get-order.tool.js";
import { listOrders } from "./tools/list-orders.tool.js";
import { AuditMiddleware } from "./middleware/audit.middleware.js";

const app = new McpApplication("order-service");

// Register dependencies
app.register(OrderRepository);

// Register tools
app.registerTool(getOrder);
app.registerTool(listOrders);

// Register middleware
app.use(new AuditMiddleware());

// Lifecycle hooks
app.onReady(() => {
  process.stderr.write("[order-service] MCP server ready\n");
  process.stderr.write("[order-service] Tools: get_order, list_orders\n");
});

app.onShutdown(() => {
  process.stderr.write("[order-service] Shutting down...\n");
});

// Start the server
await app.run();
