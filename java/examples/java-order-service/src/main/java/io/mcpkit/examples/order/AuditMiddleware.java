package io.mcpkit.examples.order;

import io.mcpkit.middleware.Middleware;
import io.mcpkit.middleware.MiddlewareChain;
import io.mcpkit.types.ToolContext;

/**
 * Audit middleware that logs tool invocations with traceId, tool name, and elapsed time.
 *
 * <p>Order: 200 (runs after ValidationMiddleware at order=100).
 *
 * <p>Demonstrates:
 * <ul>
 *   <li>Custom middleware implementation</li>
 *   <li>Pre/post hook pattern (before and after next())</li>
 *   <li>Error capture and re-throw</li>
 *   <li>Using ToolContext.attributes for cross-middleware data sharing</li>
 * </ul>
 */
public class AuditMiddleware implements Middleware {

    @Override
    public int getOrder() {
        return 200;
    }

    @Override
    public String getName() {
        return "audit";
    }

    @Override
    public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
        long startTime = System.currentTimeMillis();
        ctx.setAttribute("startTime", startTime);

        String toolName = ctx.getTool().name();
        String traceId = ctx.getTraceId();

        System.err.printf("[audit] START traceId=%s tool=%s%n", traceId, toolName);

        try {
            Object result = next.execute();
            long elapsed = System.currentTimeMillis() - startTime;
            System.err.printf("[audit] SUCCESS traceId=%s tool=%s elapsed=%dms%n",
                    traceId, toolName, elapsed);
            return result;
        } catch (Exception e) {
            long elapsed = System.currentTimeMillis() - startTime;
            System.err.printf("[audit] ERROR traceId=%s tool=%s elapsed=%dms error=%s%n",
                    traceId, toolName, elapsed, e.getMessage());
            throw e;
        }
    }
}
