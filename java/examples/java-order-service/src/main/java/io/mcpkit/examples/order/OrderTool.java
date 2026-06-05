package io.mcpkit.examples.order;

import io.mcpkit.annotation.McpInject;
import io.mcpkit.annotation.McpParam;
import io.mcpkit.annotation.McpTool;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * MCP Tool class for order management.
 *
 * <p>Demonstrates:
 * <ul>
 *   <li>Multiple @McpTool methods in one class</li>
 *   <li>@McpInject for dependency injection (OrderRepository)</li>
 *   <li>Jakarta BV annotations for parameter validation</li>
 *   <li>Optional parameters with defaultValue</li>
 * </ul>
 */
public class OrderTool {

    /**
     * Retrieves a single order by its ID.
     */
    @McpTool(description = "Get an order by its ID", tags = {"orders", "read"})
    public Map<String, Object> getOrder(
            @McpParam(value = "orderId", description = "Order ID (format: O + 10 digits)")
            @NotBlank @Pattern(regexp = "^O\\d{10}$")
            String orderId,

            @McpInject OrderRepository repo
    ) {
        return repo.findById(orderId)
                .map(OrderRepository.Order::toMap)
                .orElseThrow(() -> new RuntimeException("Order not found: " + orderId));
    }

    /**
     * Lists orders with optional filtering by customer or status.
     */
    @McpTool(description = "List orders, optionally filtered by customer or status", tags = {"orders", "read"})
    public List<Map<String, Object>> listOrders(
            @McpParam(value = "customer", description = "Filter by customer name (optional)", defaultValue = "")
            String customer,

            @McpParam(value = "status", description = "Filter by status: PENDING, SHIPPED, DELIVERED (optional)", defaultValue = "")
            String status,

            @McpInject OrderRepository repo
    ) {
        List<OrderRepository.Order> orders;

        if (!customer.isEmpty()) {
            orders = repo.findByCustomer(customer);
        } else if (!status.isEmpty()) {
            orders = repo.findByStatus(status);
        } else {
            orders = repo.findAll();
        }

        return orders.stream()
                .map(OrderRepository.Order::toMap)
                .collect(Collectors.toList());
    }
}
