package io.mcpkit.middleware;

import io.mcpkit.types.ToolContext;

/**
 * Middleware interface for the mcp-kit onion model pipeline.
 *
 * <p>Middleware wraps tool invocations. Lower {@code order} values execute first (outer layer).
 * Call {@code next.execute()} to pass control to the next middleware or the tool itself.
 *
 * <p>Example:
 * <pre>{@code
 * public class TimingMiddleware implements Middleware {
 *     public int getOrder() { return 50; }
 *     public String getName() { return "timing"; }
 *
 *     public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
 *         long start = System.currentTimeMillis();
 *         try {
 *             return next.execute();
 *         } finally {
 *             long elapsed = System.currentTimeMillis() - start;
 *             System.out.println(ctx.getTool().name() + " took " + elapsed + "ms");
 *         }
 *     }
 * }
 * }</pre>
 */
public interface Middleware {

    /**
     * Execution order. Lower values run first (outer layer of the onion).
     * Built-in ValidationMiddleware uses order=100.
     */
    int getOrder();

    /**
     * Human-readable name for this middleware (used in trace logs).
     */
    String getName();

    /**
     * Execute this middleware.
     *
     * @param ctx  the tool context for this invocation
     * @param next the next step in the chain (call to continue)
     * @return the result from the tool (or a transformed result)
     * @throws Exception if this middleware or any inner step fails
     */
    Object execute(ToolContext ctx, MiddlewareChain next) throws Exception;
}
