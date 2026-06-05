package io.mcpkit.testing;

import io.mcpkit.application.McpApplication;
import io.mcpkit.container.SimpleContainer;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.types.ToolDescriptor;
import io.mcpkit.types.UserPrincipal;

import java.util.*;

/**
 * Test utility for mcp-kit tools.
 *
 * <p>Allows calling tools directly without a Transport layer,
 * injecting mocks, simulating user identity, and inspecting middleware traces.
 *
 * <p>Usage:
 * <pre>{@code
 * McpApplication app = new McpApplication("test");
 * app.register(OrderRepository.class);
 * app.registerTool(new OrderTool(), "getOrder");
 *
 * McpTestContext ctx = McpTestContext.withApp(app);
 * ctx.mock(OrderRepository.class, mockRepo);
 * ctx.asUser(new UserPrincipal("u1", List.of("admin")));
 *
 * Object result = ctx.callTool("get_order", Map.of("orderId", "O1234567890"));
 * List<String> trace = ctx.getMiddlewareTrace();
 * }</pre>
 */
public class McpTestContext {

    private final McpApplication app;
    private final SimpleContainer testContainer;
    private UserPrincipal currentUser;
    private final List<String> middlewareTrace = new ArrayList<>();

    private McpTestContext(McpApplication app) {
        this.app = app;
        // Create a child container that inherits app's registrations.
        // Mocks registered via mock() will override the parent's bindings.
        this.testContainer = app.getContainer().createChild();
    }

    /**
     * Creates a test context wrapping the given application.
     */
    public static McpTestContext withApp(McpApplication app) {
        return new McpTestContext(app);
    }

    /**
     * Overrides a dependency in the test container.
     * The mock takes precedence over the application's container.
     */
    public <T> McpTestContext mock(Class<T> type, T instance) {
        testContainer.registerValue(type, instance);
        return this;
    }

    /**
     * Sets the user principal for subsequent callTool() invocations.
     */
    public McpTestContext asUser(UserPrincipal user) {
        this.currentUser = user;
        return this;
    }

    /**
     * Calls a tool by name with the given arguments.
     * Runs the full middleware pipeline (including validation).
     *
     * @throws MCPKitError with MCPKIT-CORE-004 if tool not found
     */
    public Object callTool(String toolName, Map<String, Object> args) throws Exception {
        middlewareTrace.clear();

        Optional<ToolDescriptor> descriptorOpt = app.getToolDescriptor(toolName);
        if (descriptorOpt.isEmpty()) {
            throw new MCPKitError(
                    ErrorCodes.CORE_TOOL_NOT_FOUND,
                    "Tool '" + toolName + "' is not registered. " +
                    "Available tools: " + app.getAllToolDescriptors().stream()
                            .map(ToolDescriptor::name).toList()
            );
        }

        return app.callToolWithContainer(toolName, new HashMap<>(args), currentUser, testContainer, middlewareTrace);
    }

    /**
     * Returns the list of middleware names in the order they were executed
     * during the last callTool() invocation.
     */
    public List<String> getMiddlewareTrace() {
        return List.copyOf(middlewareTrace);
    }

    /**
     * Resets the user principal to null.
     */
    public McpTestContext resetUser() {
        this.currentUser = null;
        return this;
    }
}
