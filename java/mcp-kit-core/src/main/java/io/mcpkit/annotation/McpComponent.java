package io.mcpkit.annotation;

import java.lang.annotation.*;

/**
 * Marks a class as a mcp-kit managed component.
 * Classes annotated with @McpComponent can be auto-discovered and registered
 * into the global SimpleContainer.
 *
 * <p>Usage:
 * <pre>{@code
 * @McpComponent
 * public class OrderRepository {
 *     // ...
 * }
 * }</pre>
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface McpComponent {
}
