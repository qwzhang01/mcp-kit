package io.mcpkit;

import io.mcpkit.annotation.McpInject;
import io.mcpkit.annotation.McpParam;
import io.mcpkit.annotation.McpTool;
import io.mcpkit.application.ToolDescriptorBuilder;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.types.ToolDescriptor;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("ToolDescriptorBuilder")
class ToolDescriptorBuilderTest {

    @Test
    @DisplayName("builds descriptor from basic @McpTool annotation")
    void basicDeclaration() throws Exception {
        Method m = SampleTools.class.getMethod("basicTool", String.class);
        ToolDescriptor desc = ToolDescriptorBuilder.build(m);

        assertEquals("basic_tool", desc.name()); // camelCase → snake_case
        assertEquals("A basic tool", desc.description());
        assertNotNull(desc.inputSchema());
        assertEquals("object", desc.inputSchema().getString("type"));
    }

    @Test
    @DisplayName("uses explicit name from @McpTool(name = ...)")
    void explicitName() throws Exception {
        Method m = SampleTools.class.getMethod("explicitNameTool", String.class);
        ToolDescriptor desc = ToolDescriptorBuilder.build(m);
        assertEquals("my_custom_name", desc.name());
    }

    @Test
    @DisplayName("generates properties for @McpParam parameters")
    void paramProperties() throws Exception {
        Method m = SampleTools.class.getMethod("multiParamTool", String.class, int.class);
        ToolDescriptor desc = ToolDescriptorBuilder.build(m);

        assertTrue(desc.inputSchema().getJSONObject("properties").has("name"));
        assertTrue(desc.inputSchema().getJSONObject("properties").has("age"));
        assertEquals("string", desc.inputSchema().getJSONObject("properties").getJSONObject("name").getString("type"));
        assertEquals("integer", desc.inputSchema().getJSONObject("properties").getJSONObject("age").getString("type"));
    }

    @Test
    @DisplayName("adds @NotBlank params to required array")
    void requiredParams() throws Exception {
        Method m = SampleTools.class.getMethod("requiredParamTool", String.class);
        ToolDescriptor desc = ToolDescriptorBuilder.build(m);

        assertTrue(desc.inputSchema().getJSONArray("required").toList().contains("message"));
    }

    @Test
    @DisplayName("includes @Pattern constraint in schema")
    void patternConstraint() throws Exception {
        Method m = SampleTools.class.getMethod("patternTool", String.class);
        ToolDescriptor desc = ToolDescriptorBuilder.build(m);

        String pattern = desc.inputSchema().getJSONObject("properties")
                .getJSONObject("orderId").getString("pattern");
        assertEquals("^O\\d{10}$", pattern);
    }

    @Test
    @DisplayName("excludes @McpInject parameters from schema")
    void injectParamExcluded() throws Exception {
        Method m = SampleTools.class.getMethod("injectTool", String.class, Object.class);
        ToolDescriptor desc = ToolDescriptorBuilder.build(m);

        assertTrue(desc.inputSchema().getJSONObject("properties").has("input"));
        assertFalse(desc.inputSchema().getJSONObject("properties").has("service"));
    }

    @Test
    @DisplayName("throws MCPKIT-CORE-002 when description is blank")
    void throwsForBlankDescription() throws Exception {
        Method m = SampleTools.class.getMethod("noDescTool", String.class);
        MCPKitError error = assertThrows(MCPKitError.class, () -> ToolDescriptorBuilder.build(m));
        assertEquals(ErrorCodes.CORE_MISSING_DESCRIPTION, error.getCode());
    }

    @Test
    @DisplayName("toSnakeCase converts camelCase correctly")
    void snakeCaseConversion() {
        assertEquals("get_order", ToolDescriptorBuilder.toSnakeCase("getOrder"));
        assertEquals("list_order_items", ToolDescriptorBuilder.toSnakeCase("listOrderItems"));
        assertEquals("echo", ToolDescriptorBuilder.toSnakeCase("echo"));
        assertEquals("get_o_auth_token", ToolDescriptorBuilder.toSnakeCase("getOAuthToken"));
    }

    // ── Fixtures ──────────────────────────────────────────────────────────────

    static class SampleTools {

        @McpTool(description = "A basic tool")
        public String basicTool(@McpParam("input") String input) { return input; }

        @McpTool(name = "my_custom_name", description = "Explicit name tool")
        public String explicitNameTool(@McpParam("input") String input) { return input; }

        @McpTool(description = "Multi param tool")
        public String multiParamTool(
                @McpParam("name") String name,
                @McpParam("age") int age) { return name + age; }

        @McpTool(description = "Required param tool")
        public String requiredParamTool(
                @McpParam("message") @NotBlank String message) { return message; }

        @McpTool(description = "Pattern tool")
        public String patternTool(
                @McpParam("orderId") @Pattern(regexp = "^O\\d{10}$") String orderId) { return orderId; }

        @McpTool(description = "Inject tool")
        public String injectTool(
                @McpParam("input") String input,
                @McpInject Object service) { return input; }

        @McpTool(description = "")
        public String noDescTool(@McpParam("x") String x) { return x; }
    }
}
