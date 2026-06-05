package io.mcpkit.middleware;

/**
 * Represents the next step in the middleware chain.
 * Call {@code execute()} to pass control to the next middleware or the tool.
 */
@FunctionalInterface
public interface MiddlewareChain {
    Object execute() throws Exception;
}
