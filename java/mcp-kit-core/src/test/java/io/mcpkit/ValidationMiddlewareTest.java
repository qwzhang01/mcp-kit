package io.mcpkit;

import io.mcpkit.annotation.McpParam;
import io.mcpkit.annotation.McpTool;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.middleware.Middleware;
import io.mcpkit.middleware.MiddlewareChain;
import io.mcpkit.types.ToolContext;
import io.mcpkit.validation.ValidationMiddleware;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("ValidationMiddleware")
class ValidationMiddlewareTest {

    private Object runValidation(Method method, Map<String, Object> args) throws Exception {
        ValidationMiddleware vm = new ValidationMiddleware(method);
        io.mcpkit.types.ToolDescriptor desc = new io.mcpkit.types.ToolDescriptor("test", "test", null);
        ToolContext ctx = ToolContext.create(desc, new HashMap<>(args));
        return vm.execute(ctx, () -> "ok");
    }

    @Test
    @DisplayName("passes validation when all constraints satisfied")
    void passesValidation() throws Exception {
        Method m = SampleTools.class.getMethod("patternTool", String.class);
        Object result = runValidation(m, Map.of("orderId", "O1234567890"));
        assertEquals("ok", result);
    }

    @Test
    @DisplayName("throws MCPKIT-VAL-001 when @Pattern not matched")
    void failsPatternValidation() throws Exception {
        Method m = SampleTools.class.getMethod("patternTool", String.class);
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> runValidation(m, Map.of("orderId", "INVALID")));
        assertEquals(ErrorCodes.VAL_CONSTRAINT_VIOLATION, error.getCode());
        assertFalse(error.getDetails().isEmpty());
        assertEquals("orderId", error.getDetails().get(0).get("field"));
    }

    @Test
    @DisplayName("throws MCPKIT-VAL-001 when @NotBlank field is missing")
    void failsRequiredField() throws Exception {
        Method m = SampleTools.class.getMethod("requiredTool", String.class);
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> runValidation(m, Map.of()));
        assertEquals(ErrorCodes.VAL_CONSTRAINT_VIOLATION, error.getCode());
        assertEquals("message", error.getDetails().get(0).get("field"));
    }

    @Test
    @DisplayName("throws MCPKIT-VAL-001 when type conversion fails")
    void failsTypeConversion() throws Exception {
        Method m = SampleTools.class.getMethod("intTool", int.class);
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> runValidation(m, Map.of("count", "not-a-number")));
        assertEquals(ErrorCodes.VAL_CONSTRAINT_VIOLATION, error.getCode());
    }

    @Test
    @DisplayName("coerces string '42' to int 42")
    void coercesStringToInt() throws Exception {
        Method m = SampleTools.class.getMethod("intTool", int.class);
        ToolContext ctx = ToolContext.create(
                new io.mcpkit.types.ToolDescriptor("test", "test", null),
                new HashMap<>(Map.of("count", "42")));
        ValidationMiddleware vm = new ValidationMiddleware(m);
        vm.execute(ctx, () -> null);
        assertEquals(42, ctx.getArgs().get("count"));
    }

    @Test
    @DisplayName("fills in defaultValue when parameter is absent")
    void fillsDefaultValue() throws Exception {
        Method m = SampleTools.class.getMethod("defaultTool", String.class);
        ToolContext ctx = ToolContext.create(
                new io.mcpkit.types.ToolDescriptor("test", "test", null),
                new HashMap<>());
        ValidationMiddleware vm = new ValidationMiddleware(m);
        vm.execute(ctx, () -> null);
        assertEquals("ALL", ctx.getArgs().get("status"));
    }

    // ── Fixtures ──────────────────────────────────────────────────────────────

    static class SampleTools {
        @McpTool(description = "Pattern tool")
        public String patternTool(
                @McpParam("orderId") @Pattern(regexp = "^O\\d{10}$") String orderId) { return orderId; }

        @McpTool(description = "Required tool")
        public String requiredTool(
                @McpParam("message") @NotBlank String message) { return message; }

        @McpTool(description = "Int tool")
        public String intTool(
                @McpParam("count") int count) { return String.valueOf(count); }

        @McpTool(description = "Default tool")
        public String defaultTool(
                @McpParam(value = "status", defaultValue = "ALL") String status) { return status; }
    }
}
