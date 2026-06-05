package io.mcpkit.examples.order;

import io.mcpkit.annotation.McpComponent;

import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * In-memory order repository.
 * Annotated with @McpComponent for IoC container auto-registration.
 *
 * <p>In a real application, this would be backed by a database.
 */
@McpComponent
public class OrderRepository {

    private final Map<String, Order> orders = new LinkedHashMap<>();

    public OrderRepository() {
        // Seed with sample data
        addOrder(new Order("O0000000001", "Alice", "PENDING", 99.99, LocalDateTime.now().minusDays(2)));
        addOrder(new Order("O0000000002", "Bob", "SHIPPED", 249.50, LocalDateTime.now().minusDays(1)));
        addOrder(new Order("O0000000003", "Alice", "DELIVERED", 15.00, LocalDateTime.now().minusHours(3)));
        addOrder(new Order("O0000000004", "Charlie", "PENDING", 500.00, LocalDateTime.now().minusMinutes(30)));
    }

    private void addOrder(Order order) {
        orders.put(order.id(), order);
    }

    public Optional<Order> findById(String id) {
        return Optional.ofNullable(orders.get(id));
    }

    public List<Order> findByCustomer(String customer) {
        return orders.values().stream()
                .filter(o -> o.customer().equalsIgnoreCase(customer))
                .collect(Collectors.toList());
    }

    public List<Order> findByStatus(String status) {
        return orders.values().stream()
                .filter(o -> o.status().equalsIgnoreCase(status))
                .collect(Collectors.toList());
    }

    public List<Order> findAll() {
        return List.copyOf(orders.values());
    }

    public record Order(
            String id,
            String customer,
            String status,
            double amount,
            LocalDateTime createdAt
    ) {
        public Map<String, Object> toMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("id", id);
            map.put("customer", customer);
            map.put("status", status);
            map.put("amount", amount);
            map.put("createdAt", createdAt.toString());
            return map;
        }
    }
}
