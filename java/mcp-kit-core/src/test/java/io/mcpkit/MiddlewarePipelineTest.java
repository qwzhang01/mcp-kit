package io.mcpkit;

import io.mcpkit.middleware.Middleware;
import io.mcpkit.middleware.MiddlewareChain;
import io.mcpkit.middleware.MiddlewarePipeline;
import io.mcpkit.types.ToolContext;
import io.mcpkit.types.ToolDescriptor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("MiddlewarePipeline")
class MiddlewarePipelineTest {

    private ToolContext makeCtx() {
        ToolDescriptor desc = new ToolDescriptor("test_tool", "Test", null);
        return ToolContext.create(desc, Map.of());
    }

    @Test
    @DisplayName("executes middleware in order ascending (outer → inner)")
    void executesInOrder() throws Exception {
        List<String> trace = new ArrayList<>();

        Middleware m10 = new RecordingMiddleware(10, "m10", trace);
        Middleware m20 = new RecordingMiddleware(20, "m20", trace);
        Middleware m5 = new RecordingMiddleware(5, "m5", trace);

        MiddlewarePipeline pipeline = new MiddlewarePipeline(List.of(m10, m20, m5));
        pipeline.execute(makeCtx(), () -> { trace.add("tool"); return "result"; });

        assertEquals(List.of("m5", "m10", "m20", "tool"), trace);
    }

    @Test
    @DisplayName("middleware can insert logic before and after next()")
    void beforeAndAfterNext() throws Exception {
        List<String> trace = new ArrayList<>();

        Middleware wrapper = new Middleware() {
            public int getOrder() { return 1; }
            public String getName() { return "wrapper"; }
            public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
                trace.add("before");
                Object result = next.execute();
                trace.add("after");
                return result;
            }
        };

        MiddlewarePipeline pipeline = new MiddlewarePipeline(List.of(wrapper));
        pipeline.execute(makeCtx(), () -> { trace.add("tool"); return "ok"; });

        assertEquals(List.of("before", "tool", "after"), trace);
    }

    @Test
    @DisplayName("middleware can catch and transform errors from inner layers")
    void catchesInnerErrors() throws Exception {
        Middleware errorCatcher = new Middleware() {
            public int getOrder() { return 1; }
            public String getName() { return "catcher"; }
            public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
                try {
                    return next.execute();
                } catch (RuntimeException e) {
                    return "caught: " + e.getMessage();
                }
            }
        };

        MiddlewarePipeline pipeline = new MiddlewarePipeline(List.of(errorCatcher));
        Object result = pipeline.execute(makeCtx(), () -> { throw new RuntimeException("boom"); });

        assertEquals("caught: boom", result);
    }

    @Test
    @DisplayName("getMiddlewareNames returns names in execution order")
    void getMiddlewareNames() {
        Middleware m10 = new RecordingMiddleware(10, "m10", new ArrayList<>());
        Middleware m5 = new RecordingMiddleware(5, "m5", new ArrayList<>());
        Middleware m20 = new RecordingMiddleware(20, "m20", new ArrayList<>());

        MiddlewarePipeline pipeline = new MiddlewarePipeline(List.of(m10, m5, m20));
        assertEquals(List.of("m5", "m10", "m20"), pipeline.getMiddlewareNames());
    }

    @Test
    @DisplayName("empty pipeline calls tool directly")
    void emptyPipeline() throws Exception {
        MiddlewarePipeline pipeline = new MiddlewarePipeline(List.of());
        Object result = pipeline.execute(makeCtx(), () -> "direct");
        assertEquals("direct", result);
    }

    // ── Fixtures ──────────────────────────────────────────────────────────────

    static class RecordingMiddleware implements Middleware {
        private final int order;
        private final String name;
        private final List<String> trace;

        RecordingMiddleware(int order, String name, List<String> trace) {
            this.order = order;
            this.name = name;
            this.trace = trace;
        }

        public int getOrder() { return order; }
        public String getName() { return name; }

        public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
            trace.add(name);
            return next.execute();
        }
    }
}
