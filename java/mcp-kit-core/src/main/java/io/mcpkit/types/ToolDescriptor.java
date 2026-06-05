package io.mcpkit.types;

import org.json.JSONObject;
import java.util.List;

/**
 * Describes a registered MCP Tool.
 * The structure is aligned with the TypeScript ToolDescriptor to ensure
 * cross-language consistency in the JSON Schema output.
 */
public record ToolDescriptor(
        String name,
        String description,
        JSONObject inputSchema,
        List<String> tags
) {
    public ToolDescriptor {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("ToolDescriptor.name must not be blank");
        }
        if (description == null || description.isBlank()) {
            throw new IllegalArgumentException("ToolDescriptor.description must not be blank");
        }
        if (inputSchema == null) {
            inputSchema = defaultSchema();
        }
        tags = tags != null ? List.copyOf(tags) : List.of();
    }

    /** Convenience constructor without tags. */
    public ToolDescriptor(String name, String description, JSONObject inputSchema) {
        this(name, description, inputSchema, List.of());
    }

    private static JSONObject defaultSchema() {
        JSONObject schema = new JSONObject();
        schema.put("type", "object");
        schema.put("properties", new JSONObject());
        schema.put("required", new org.json.JSONArray());
        return schema;
    }

    /**
     * Converts this descriptor to a JSON representation suitable for MCP list_tools response.
     */
    public JSONObject toJson() {
        JSONObject json = new JSONObject();
        json.put("name", name);
        json.put("description", description);
        json.put("inputSchema", inputSchema);
        if (!tags.isEmpty()) {
            json.put("tags", tags);
        }
        return json;
    }
}
