package io.mcpkit.examples.hello;

import io.mcpkit.annotation.McpParam;
import io.mcpkit.annotation.McpTool;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.Map;

/**
 * A simple echo tool demonstrating @McpTool and @McpParam annotations.
 *
 * <p>This is the minimal example of a mcp-kit tool:
 * <ol>
 *   <li>Annotate the method with {@code @McpTool(description = "...")}</li>
 *   <li>Annotate each input parameter with {@code @McpParam("paramName")}</li>
 *   <li>Add Jakarta BV annotations for validation</li>
 * </ol>
 */
public class EchoTool {

    /**
     * Echoes the input message back with an optional prefix.
     */
    @McpTool(description = "Echo a message back, optionally with a prefix")
    public Map<String, String> echo(
            @McpParam(value = "message", description = "The message to echo")
            @NotBlank @Size(max = 500)
            String message,

            @McpParam(value = "prefix", description = "Optional prefix to prepend", defaultValue = "")
            String prefix
    ) {
        String result = prefix.isEmpty() ? message : prefix + " " + message;
        return Map.of(
                "original", message,
                "result", result
        );
    }

    /**
     * Returns a greeting for the given name.
     */
    @McpTool(name = "greet", description = "Generate a greeting message")
    public String greet(
            @McpParam(value = "name", description = "Name to greet")
            @NotBlank @Size(min = 1, max = 100)
            String name
    ) {
        return "Hello, " + name + "! Welcome to mcp-kit Java.";
    }
}
