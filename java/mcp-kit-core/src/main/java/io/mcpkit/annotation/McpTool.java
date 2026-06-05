package io.mcpkit.annotation;

import java.lang.annotation.*;

/**
 * Marks a method as an MCP Tool.
 *
 * <p>Usage:
 * <pre>{@code
 * @McpTool(description = "Get order by ID")
 * public OrderResult getOrder(@McpParam("orderId") @NotNull String orderId) {
 *     // ...
 * }
 * }</pre>
 *
 * <p>The tool name defaults to the method name converted to snake_case.
 * Use {@code name} to override explicitly.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface McpTool {

    /**
     * Human-readable description of what this tool does.
     * Required - will cause MCPKIT-CORE-002 if blank.
     */
    String description();

    /**
     * Explicit tool name (snake_case recommended).
     * Defaults to empty string, which causes the framework to derive
     * the name from the method name (camelCase → snake_case).
     */
    String name() default "";

    /**
     * Optional tags for categorization.
     */
    String[] tags() default {};
}
