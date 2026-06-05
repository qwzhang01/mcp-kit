package io.mcpkit.examples.order;

import io.mcpkit.application.McpApplication;

/**
 * Entry point for the java-order-service MCP service.
 *
 * <p>Demonstrates enterprise-grade setup:
 * <ol>
 *   <li>Dependency injection with register()</li>
 *   <li>Multiple tools from one class</li>
 *   <li>Custom middleware (AuditMiddleware)</li>
 *   <li>Lifecycle hooks</li>
 * </ol>
 *
 * <p>Evolution from hello-world:
 * <ul>
 *   <li>hello-world: single tool, no DI, no middleware</li>
 *   <li>order-service: multiple tools, @McpInject DI, custom middleware, lifecycle hooks</li>
 * </ul>
 */
public class Main {

    public static void main(String[] args) {
        McpApplication app = new McpApplication("order-service");

        // Register dependencies in IoC container
        app.register(OrderRepository.class);

        // Register custom middleware
        app.use(new AuditMiddleware());

        // Register tools
        OrderTool orderTool = new OrderTool();
        app.registerTool(orderTool, "getOrder");
        app.registerTool(orderTool, "listOrders");

        // Lifecycle hooks
        app.onReady(() -> System.err.println("[order-service] Ready! Tools: get_order, list_orders"));
        app.onShutdown(() -> System.err.println("[order-service] Shutting down gracefully..."));

        // Start the server
        app.run();
    }
}
