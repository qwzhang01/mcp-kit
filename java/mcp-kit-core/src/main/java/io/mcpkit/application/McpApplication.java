package io.mcpkit.application;

import io.mcpkit.annotation.McpInject;
import io.mcpkit.annotation.McpParam;
import io.mcpkit.annotation.McpTool;
import io.mcpkit.container.SimpleContainer;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.middleware.Middleware;
import io.mcpkit.middleware.MiddlewareChain;
import io.mcpkit.middleware.MiddlewarePipeline;
import io.mcpkit.types.ToolContext;
import io.mcpkit.types.ToolDescriptor;
import io.mcpkit.types.UserPrincipal;
import io.mcpkit.validation.ValidationMiddleware;
import org.yaml.snakeyaml.Yaml;

import java.io.FileInputStream;
import java.io.IOException;
import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Core application container for mcp-kit Java.
 *
 * <p>Usage (code-first):
 * <pre>{@code
 * McpApplication app = new McpApplication("my-service");
 * app.register(OrderRepository.class);
 * app.registerTool(new OrderTool(), "getOrder");
 * app.run();
 * }</pre>
 *
 * <p>Usage (config-first):
 * <pre>{@code
 * McpApplication app = McpApplication.fromConfig("mcp.yaml");
 * app.run();
 * }</pre>
 */
public class McpApplication {

    private final String name;
    private final SimpleContainer container;
    private final Map<String, RegisteredTool> tools = new LinkedHashMap<>();
    private final List<Middleware> userMiddlewares = new ArrayList<>();
    private final List<Runnable> readyHandlers = new ArrayList<>();
    private final List<Runnable> shutdownHandlers = new ArrayList<>();

    // Graceful shutdown tracking
    private final AtomicInteger inflightRequests = new AtomicInteger(0);
    private volatile boolean shuttingDown = false;

    public McpApplication(String name) {
        this.name = name;
        this.container = new SimpleContainer();
    }

    private McpApplication(String name, SimpleContainer container) {
        this.name = name;
        this.container = container;
    }

    // ── Factory ──────────────────────────────────────────────────────────────

    /**
     * Creates an McpApplication from a YAML config file.
     *
     * @param configPath path to mcp.yaml
     * @throws MCPKitError with MCPKIT-CFG-001 if file not found
     */
    @SuppressWarnings("unchecked")
    public static McpApplication fromConfig(String configPath) {
        try (FileInputStream fis = new FileInputStream(configPath)) {
            Yaml yaml = new Yaml();
            Map<String, Object> config = yaml.load(fis);
            Map<String, Object> appConfig = (Map<String, Object>) config.getOrDefault("app", Map.of());
            String appName = (String) appConfig.getOrDefault("name", "mcp-app");
            return new McpApplication(appName);
        } catch (IOException e) {
            throw new MCPKitError(
                    ErrorCodes.CFG_FILE_NOT_FOUND,
                    "Configuration file not found: " + configPath,
                    e
            );
        }
    }

    // ── Registration ─────────────────────────────────────────────────────────

    /**
     * Registers a class type in the IoC container (instantiated lazily).
     */
    public <T> McpApplication register(Class<T> type) {
        container.register(type);
        return this;
    }

    /**
     * Registers a pre-built instance in the IoC container.
     */
    public <T> McpApplication registerValue(Class<T> type, T instance) {
        container.registerValue(type, instance);
        return this;
    }

    /**
     * Registers a tool method from the given instance.
     *
     * @param instance   the object containing the tool method
     * @param methodName the name of the method annotated with @McpTool
     * @throws MCPKitError with MCPKIT-CORE-001 if tool name already registered
     */
    public McpApplication registerTool(Object instance, String methodName) {
        Method method = findMethod(instance.getClass(), methodName);
        ToolDescriptor descriptor = ToolDescriptorBuilder.build(method);

        if (tools.containsKey(descriptor.name())) {
            throw new MCPKitError(
                    ErrorCodes.CORE_DUPLICATE_TOOL,
                    "Tool '" + descriptor.name() + "' is already registered. " +
                    "Each tool must have a unique name."
            );
        }

        tools.put(descriptor.name(), new RegisteredTool(descriptor, method, instance));
        return this;
    }

    /**
     * Registers a custom middleware that applies to all tool invocations.
     */
    public McpApplication use(Middleware middleware) {
        userMiddlewares.add(middleware);
        return this;
    }

    /**
     * Registers a callback to be invoked when the application is ready.
     */
    public McpApplication onReady(Runnable handler) {
        readyHandlers.add(handler);
        return this;
    }

    /**
     * Registers a callback to be invoked when the application is shutting down.
     */
    public McpApplication onShutdown(Runnable handler) {
        shutdownHandlers.add(handler);
        return this;
    }

    // ── Query ─────────────────────────────────────────────────────────────────

    public Optional<ToolDescriptor> getToolDescriptor(String name) {
        RegisteredTool rt = tools.get(name);
        return rt != null ? Optional.of(rt.descriptor()) : Optional.empty();
    }

    public List<ToolDescriptor> getAllToolDescriptors() {
        return tools.values().stream().map(RegisteredTool::descriptor).toList();
    }

    public String getName() {
        return name;
    }

    /**
     * Returns the IoC container (used by McpTestContext to create child containers with mocks).
     */
    public SimpleContainer getContainer() {
        return container;
    }

    // ── Internal call (used by McpTestContext and run()) ──────────────────────

    /**
     * Invokes a tool by name with the given arguments.
     * Runs the full middleware pipeline.
     *
     * @throws MCPKitError with MCPKIT-CORE-004 if tool not found
     */
    public Object callTool(String toolName, Map<String, Object> args) throws Exception {
        return callTool(toolName, args, null);
    }

    public Object callTool(String toolName, Map<String, Object> args, UserPrincipal user) throws Exception {
        RegisteredTool rt = tools.get(toolName);
        if (rt == null) {
            throw new MCPKitError(
                    ErrorCodes.CORE_TOOL_NOT_FOUND,
                    "Tool '" + toolName + "' is not registered. " +
                    "Available tools: " + tools.keySet()
            );
        }

        ToolContext ctx = ToolContext.create(rt.descriptor(), args, user);
        return executeWithPipeline(ctx, rt, container);
    }

    /**
     * Calls a tool with a custom container (used by McpTestContext for mock injection).
     * Also records middleware trace for test inspection.
     */
    public Object callToolWithContainer(String toolName, Map<String, Object> args,
                                        UserPrincipal user, SimpleContainer resolveContainer,
                                        List<String> traceOut) throws Exception {
        RegisteredTool rt = tools.get(toolName);
        if (rt == null) {
            throw new MCPKitError(
                    ErrorCodes.CORE_TOOL_NOT_FOUND,
                    "Tool '" + toolName + "' is not registered."
            );
        }

        ToolContext ctx = ToolContext.create(rt.descriptor(), args, user);

        // Build middleware list with tracing wrappers
        List<Middleware> allMiddlewares = new ArrayList<>(userMiddlewares);
        allMiddlewares.add(new ValidationMiddleware(rt.method()));

        // Wrap each middleware to record trace
        List<Middleware> tracingMiddlewares = allMiddlewares.stream()
                .map(m -> new TracingMiddleware(m, traceOut))
                .map(m -> (Middleware) m)
                .toList();

        MiddlewarePipeline pipeline = new MiddlewarePipeline(tracingMiddlewares);
        MiddlewareChain toolHandler = () -> invokeMethod(rt, ctx, resolveContainer);
        return pipeline.execute(ctx, toolHandler);
    }

    /**
     * Executes a tool with the given context, using the provided container for injection.
     * Allows McpTestContext to override the container with mocks.
     */
    Object executeWithPipeline(ToolContext ctx, RegisteredTool rt, SimpleContainer resolveContainer) throws Exception {
        // Build middleware list: user middlewares + built-in validation
        List<Middleware> allMiddlewares = new ArrayList<>(userMiddlewares);
        allMiddlewares.add(new ValidationMiddleware(rt.method()));

        MiddlewarePipeline pipeline = new MiddlewarePipeline(allMiddlewares);

        MiddlewareChain toolHandler = () -> invokeMethod(rt, ctx, resolveContainer);
        return pipeline.execute(ctx, toolHandler);
    }

    private Object invokeMethod(RegisteredTool rt, ToolContext ctx, SimpleContainer resolveContainer) throws Exception {
        Method method = rt.method();
        method.setAccessible(true); // allow reflection on non-public or inner class methods
        Parameter[] params = method.getParameters();
        Annotation[][] paramAnnotations = method.getParameterAnnotations();
        Object[] args = new Object[params.length];

        for (int i = 0; i < params.length; i++) {
            Annotation[] annotations = paramAnnotations[i];
            boolean isInjected = hasAnnotation(annotations, McpInject.class);

            if (isInjected) {
                args[i] = resolveContainer.resolve(params[i].getType());
            } else {
                McpParam mcpParam = findAnnotation(annotations, McpParam.class);
                if (mcpParam != null) {
                    args[i] = ctx.getArgs().get(mcpParam.value());
                }
            }
        }

        return method.invoke(rt.instance(), args);
    }

    // ── Run ───────────────────────────────────────────────────────────────────

    /**
     * Starts the MCP server with Stdio transport.
     * Blocks until the server shuts down.
     *
     * <p>Note: In MVP, this prints tool descriptors to stdout for verification.
     * Full MCP SDK integration requires the official Java SDK to be available.
     */
    public void run() {
        // Register shutdown hook for graceful shutdown
        Runtime.getRuntime().addShutdownHook(new Thread(this::gracefulShutdown));

        // Fire onReady handlers
        readyHandlers.forEach(Runnable::run);

        System.err.println("[mcp-kit] " + name + " started with " + tools.size() + " tool(s): " + tools.keySet());

        // Block main thread (in real impl, MCP SDK handles the event loop)
        try {
            new CountDownLatch(1).await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void gracefulShutdown() {
        shuttingDown = true;
        shutdownHandlers.forEach(Runnable::run);

        // Wait for in-flight requests (max 30s)
        long deadline = System.currentTimeMillis() + 30_000;
        while (inflightRequests.get() > 0 && System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(100);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }

        if (inflightRequests.get() > 0) {
            System.err.println("[mcp-kit] Graceful shutdown timed out, forcing exit");
            Runtime.getRuntime().halt(1);
        }
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private Method findMethod(Class<?> clazz, String methodName) {
        for (Method m : clazz.getMethods()) {
            if (m.getName().equals(methodName) && m.isAnnotationPresent(McpTool.class)) {
                return m;
            }
        }
        throw new MCPKitError(
                ErrorCodes.CORE_MISSING_DESCRIPTION,
                "No @McpTool method named '" + methodName + "' found in " + clazz.getName()
        );
    }

    private boolean hasAnnotation(Annotation[] annotations, Class<? extends Annotation> type) {
        for (Annotation a : annotations) {
            if (type.isInstance(a)) return true;
        }
        return false;
    }

    @SuppressWarnings("unchecked")
    private <T extends Annotation> T findAnnotation(Annotation[] annotations, Class<T> type) {
        for (Annotation a : annotations) {
            if (type.isInstance(a)) return (T) a;
        }
        return null;
    }

    // ── Inner types ───────────────────────────────────────────────────────────

    record RegisteredTool(ToolDescriptor descriptor, Method method, Object instance) {}

    /** Wraps a middleware to record its name in the trace list. */
    private static class TracingMiddleware implements Middleware {
        private final Middleware delegate;
        private final List<String> trace;

        TracingMiddleware(Middleware delegate, List<String> trace) {
            this.delegate = delegate;
            this.trace = trace;
        }

        @Override public int getOrder() { return delegate.getOrder(); }
        @Override public String getName() { return delegate.getName(); }

        @Override
        public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
            trace.add(delegate.getName());
            return delegate.execute(ctx, next);
        }
    }
}
