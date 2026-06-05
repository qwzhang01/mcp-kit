package io.mcpkit.examples.hello;

import io.mcpkit.application.McpApplication;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.testing.McpTestContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("EchoTool")
class EchoToolTest {

    private McpTestContext ctx;

    @BeforeEach
    void setUp() {
        McpApplication app = new McpApplication("hello-world-test");
        EchoTool echoTool = new EchoTool();
        app.registerTool(echoTool, "echo");
        app.registerTool(echoTool, "greet");
        ctx = McpTestContext.withApp(app);
    }

    @Test
    @DisplayName("echo returns the message unchanged when no prefix")
    @SuppressWarnings("unchecked")
    void echoNoPrefix() throws Exception {
        Map<String, String> result = (Map<String, String>) ctx.callTool("echo",
                Map.of("message", "Hello World"));
        assertEquals("Hello World", result.get("original"));
        assertEquals("Hello World", result.get("result"));
    }

    @Test
    @DisplayName("echo prepends prefix when provided")
    @SuppressWarnings("unchecked")
    void echoWithPrefix() throws Exception {
        Map<String, String> result = (Map<String, String>) ctx.callTool("echo",
                Map.of("message", "World", "prefix", "Hello"));
        assertEquals("Hello World", result.get("result"));
    }

    @Test
    @DisplayName("echo uses empty string as default prefix")
    @SuppressWarnings("unchecked")
    void echoDefaultPrefix() throws Exception {
        Map<String, String> result = (Map<String, String>) ctx.callTool("echo",
                Map.of("message", "test"));
        assertEquals("test", result.get("result"));
    }

    @Test
    @DisplayName("echo throws MCPKIT-VAL-001 when message is blank")
    void echoBlankMessage() {
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> ctx.callTool("echo", Map.of("message", "")));
        assertEquals(ErrorCodes.VAL_CONSTRAINT_VIOLATION, error.getCode());
    }

    @Test
    @DisplayName("greet returns greeting with name")
    void greetReturnsGreeting() throws Exception {
        String result = (String) ctx.callTool("greet", Map.of("name", "Alice"));
        assertTrue(result.contains("Alice"));
        assertTrue(result.contains("Hello"));
    }

    @Test
    @DisplayName("greet throws MCPKIT-VAL-001 when name is blank")
    void greetBlankName() {
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> ctx.callTool("greet", Map.of("name", "")));
        assertEquals(ErrorCodes.VAL_CONSTRAINT_VIOLATION, error.getCode());
    }

    @Test
    @DisplayName("middleware trace includes validation middleware")
    void middlewareTrace() throws Exception {
        ctx.callTool("echo", Map.of("message", "test"));
        List<String> trace = ctx.getMiddlewareTrace();
        assertTrue(trace.contains("validation"));
    }
}
