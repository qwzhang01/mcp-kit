package io.mcpkit.annotation;

import java.lang.annotation.*;

/**
 * Marks a method parameter as an MCP Tool input parameter.
 *
 * <p>The framework reads this annotation along with Jakarta Bean Validation
 * annotations to generate the tool's JSON Schema (input_schema).
 *
 * <p>Usage:
 * <pre>{@code
 * public OrderResult getOrder(
 *     @McpParam(value = "orderId", description = "Order ID in format O + 10 digits")
 *     @NotNull @Pattern(regexp = "^O\\d{10}$")
 *     String orderId
 * ) { ... }
 * }</pre>
 */
@Target(ElementType.PARAMETER)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface McpParam {

    /**
     * The parameter name as it appears in the JSON Schema.
     */
    String value();

    /**
     * Optional human-readable description for the parameter.
     */
    String description() default "";

    /**
     * Optional default value (as string). Applied when the parameter is absent.
     * Use {@code ""} to set an empty string as the default.
     * The sentinel {@code "\u0000"} (NUL char) means "no default configured".
     */
    String defaultValue() default "\u0000";
}
