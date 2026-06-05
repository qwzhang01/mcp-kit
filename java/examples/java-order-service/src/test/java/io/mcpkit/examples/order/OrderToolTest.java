package io.mcpkit.examples.order;

import io.mcpkit.application.McpApplication;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.testing.McpTestContext;
import io.mcpkit.types.UserPrincipal;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("OrderTool")
class OrderToolTest {

    private McpTestContext ctx;
    private OrderRepository realRepo;

    @BeforeEach
    void setUp() {
        McpApplication app = new McpApplication("order-service-test");
        app.register(OrderRepository.class);
        app.use(new AuditMiddleware());

        OrderTool orderTool = new OrderTool();
        app.registerTool(orderTool, "getOrder");
        app.registerTool(orderTool, "listOrders");

        ctx = McpTestContext.withApp(app);
        realRepo = new OrderRepository();
    }

    @Test
    @DisplayName("getOrder returns order for valid ID")
    @SuppressWarnings("unchecked")
    void getOrderSuccess() throws Exception {
        Map<String, Object> result = (Map<String, Object>) ctx.callTool("get_order",
                Map.of("orderId", "O0000000001"));
        assertEquals("O0000000001", result.get("id"));
        assertEquals("Alice", result.get("customer"));
    }

    @Test
    @DisplayName("getOrder throws for non-existent order")
    void getOrderNotFound() {
        assertThrows(Exception.class,
                () -> ctx.callTool("get_order", Map.of("orderId", "O9999999999")));
    }

    @Test
    @DisplayName("getOrder throws MCPKIT-VAL-001 for invalid orderId format")
    void getOrderInvalidFormat() {
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> ctx.callTool("get_order", Map.of("orderId", "INVALID")));
        assertEquals(ErrorCodes.VAL_CONSTRAINT_VIOLATION, error.getCode());
    }

    @Test
    @DisplayName("listOrders returns all orders when no filter")
    @SuppressWarnings("unchecked")
    void listOrdersAll() throws Exception {
        List<Map<String, Object>> result = (List<Map<String, Object>>) ctx.callTool("list_orders",
                Map.of());
        assertFalse(result.isEmpty());
    }

    @Test
    @DisplayName("listOrders filters by customer")
    @SuppressWarnings("unchecked")
    void listOrdersByCustomer() throws Exception {
        List<Map<String, Object>> result = (List<Map<String, Object>>) ctx.callTool("list_orders",
                Map.of("customer", "Alice"));
        assertTrue(result.stream().allMatch(o -> "Alice".equals(o.get("customer"))));
    }

    @Test
    @DisplayName("listOrders filters by status")
    @SuppressWarnings("unchecked")
    void listOrdersByStatus() throws Exception {
        List<Map<String, Object>> result = (List<Map<String, Object>>) ctx.callTool("list_orders",
                Map.of("status", "PENDING"));
        assertTrue(result.stream().allMatch(o -> "PENDING".equals(o.get("status"))));
    }

    @Test
    @DisplayName("mock injection replaces real OrderRepository")
    @SuppressWarnings("unchecked")
    void mockInjection() throws Exception {
        // Create a mock repo with only one order
        OrderRepository mockRepo = new OrderRepository() {
            @Override
            public java.util.Optional<Order> findById(String id) {
                return java.util.Optional.of(new Order("O0000000099", "MockUser", "MOCK", 0.0,
                        java.time.LocalDateTime.now()));
            }
        };

        ctx.mock(OrderRepository.class, mockRepo);
        Map<String, Object> result = (Map<String, Object>) ctx.callTool("get_order",
                Map.of("orderId", "O0000000001"));
        assertEquals("MockUser", result.get("customer"));
        assertEquals("MOCK", result.get("status"));
    }

    @Test
    @DisplayName("middleware trace includes audit and validation")
    void middlewareTrace() throws Exception {
        ctx.callTool("list_orders", Map.of());
        List<String> trace = ctx.getMiddlewareTrace();
        assertTrue(trace.contains("validation"));
        assertTrue(trace.contains("audit"));
    }

    @Test
    @DisplayName("asUser sets user principal in context")
    void asUser() throws Exception {
        ctx.asUser(new UserPrincipal("u1", List.of("admin")));
        // Just verify it doesn't throw - user is available in ctx
        ctx.callTool("list_orders", Map.of());
    }
}
