package io.mcpkit.middleware;

import io.mcpkit.types.ToolContext;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * Composes a list of {@link Middleware} instances into an onion-model pipeline.
 *
 * <p>Middleware are sorted by {@code order} ascending (lower = outer layer).
 * The innermost step is the actual tool invocation provided as a {@link MiddlewareChain}.
 *
 * <p>Execution model (order=10, order=20, tool):
 * <pre>
 *   order=10 before → order=20 before → tool → order=20 after → order=10 after
 * </pre>
 */
public class MiddlewarePipeline {

    private final List<Middleware> middlewares;

    public MiddlewarePipeline(List<Middleware> middlewares) {
        this.middlewares = new ArrayList<>(middlewares);
        this.middlewares.sort(Comparator.comparingInt(Middleware::getOrder));
    }

    /**
     * Executes the pipeline with the given context and terminal tool handler.
     *
     * @param ctx         the tool context
     * @param toolHandler the actual tool invocation (innermost step)
     * @return the result from the tool or a middleware-transformed result
     * @throws Exception if any middleware or the tool throws
     */
    public Object execute(ToolContext ctx, MiddlewareChain toolHandler) throws Exception {
        return compose(ctx, toolHandler, 0);
    }

    private Object compose(ToolContext ctx, MiddlewareChain toolHandler, int index) throws Exception {
        if (index >= middlewares.size()) {
            return toolHandler.execute();
        }
        Middleware current = middlewares.get(index);
        return current.execute(ctx, () -> compose(ctx, toolHandler, index + 1));
    }

    /**
     * Returns the names of all middleware in execution order (outer → inner).
     */
    public List<String> getMiddlewareNames() {
        return middlewares.stream()
                .map(Middleware::getName)
                .toList();
    }

    public List<Middleware> getMiddlewares() {
        return List.copyOf(middlewares);
    }
}
