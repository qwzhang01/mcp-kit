package io.mcpkit.examples.order;

import io.mcpkit.application.McpApplication;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.testing.McpTestContext;
import io.mcpkit.types.ToolContext;
import io.mcpkit.middleware.MiddlewareChain;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("AuditMiddleware")
class AuditMiddlewareTest {

    private AuditMiddleware audit;
    private ToolContext makeCtx(String toolName) {
        io.mcpkit.types.ToolDescriptor desc = new io.mcpkit.types.ToolDescriptor(toolName, "test", null);
        return io.mcpkit.types.ToolContext.create(desc, Map.of());
    }

    @BeforeEach
    void setUp() {
        audit = new AuditMiddleware();
    }

    @Test
    @DisplayName("order is 200")
    void orderIs200() {
        assertEquals(200, audit.getOrder());
    }

    @Test
    @DisplayName("name is 'audit'")
    void nameIsAudit() {
        assertEquals("audit", audit.getName());
    }

    @Test
    @DisplayName("records startTime in context attributes")
    void recordsStartTime() throws Exception {
        ToolContext ctx = makeCtx("test_tool");
        audit.execute(ctx, () -> "ok");
        assertNotNull(ctx.getAttribute("startTime"));
        assertInstanceOf(Long.class, ctx.getAttribute("startTime"));
    }

    @Test
    @DisplayName("passes result through from next()")
    void passesResult() throws Exception {
        ToolContext ctx = makeCtx("test_tool");
        Object result = audit.execute(ctx, () -> "expected-result");
        assertEquals("expected-result", result);
    }

    @Test
    @DisplayName("re-throws exceptions from inner layers")
    void rethrowsExceptions() {
        ToolContext ctx = makeCtx("test_tool");
        assertThrows(RuntimeException.class,
                () -> audit.execute(ctx, () -> { throw new RuntimeException("inner error"); }));
    }

    @Test
    @DisplayName("audit runs after validation in full pipeline")
    void auditRunsAfterValidation() throws Exception {
        McpApplication app = new McpApplication("audit-test");
        app.register(OrderRepository.class);
        app.use(new AuditMiddleware());
        app.registerTool(new OrderTool(), "listOrders");

        McpTestContext ctx = McpTestContext.withApp(app);
        ctx.callTool("list_orders", Map.of());

        List<String> trace = ctx.getMiddlewareTrace();
        int validationIdx = trace.indexOf("validation");
        int auditIdx = trace.indexOf("audit");

        assertTrue(validationIdx >= 0, "validation should be in trace");
        assertTrue(auditIdx >= 0, "audit should be in trace");
        // audit order=200 > validation order=100, so audit runs after validation in outer→inner
        // but in trace recording, lower order = earlier in list
        assertTrue(validationIdx < auditIdx, "validation (order=100) should appear before audit (order=200)");
    }
}
