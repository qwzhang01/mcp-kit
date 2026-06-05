package io.mcpkit.annotation;

import java.lang.annotation.*;

/**
 * Marks a method parameter as a dependency injection target.
 *
 * <p>Parameters annotated with @McpInject are resolved from the IoC container
 * at call time and are NOT exposed in the tool's JSON Schema (input_schema).
 *
 * <p>Usage:
 * <pre>{@code
 * public OrderResult getOrder(
 *     @McpParam("orderId") String orderId,
 *     @McpInject OrderRepository repo   // injected, not in schema
 * ) { ... }
 * }</pre>
 */
@Target(ElementType.PARAMETER)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface McpInject {
}
