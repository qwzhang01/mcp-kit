package io.mcpkit.application;

import io.mcpkit.annotation.McpInject;
import io.mcpkit.annotation.McpParam;
import io.mcpkit.annotation.McpTool;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.types.ToolDescriptor;
import jakarta.validation.constraints.*;
import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

/**
 * Builds a {@link ToolDescriptor} from a method annotated with {@link McpTool}.
 *
 * <p>Reads:
 * <ul>
 *   <li>{@code @McpTool} for name and description</li>
 *   <li>{@code @McpParam} for parameter names and descriptions</li>
 *   <li>Jakarta BV annotations for JSON Schema constraints</li>
 *   <li>{@code @McpInject} to exclude parameters from the schema</li>
 * </ul>
 */
public class ToolDescriptorBuilder {

    /**
     * Builds a ToolDescriptor from the given method.
     *
     * @param method the method annotated with @McpTool
     * @return the constructed ToolDescriptor
     * @throws MCPKitError if @McpTool is missing or description is blank
     */
    public static ToolDescriptor build(Method method) {
        McpTool toolAnnotation = method.getAnnotation(McpTool.class);
        if (toolAnnotation == null) {
            throw new MCPKitError(
                    ErrorCodes.CORE_MISSING_DESCRIPTION,
                    "Method '" + method.getName() + "' is not annotated with @McpTool"
            );
        }

        String description = toolAnnotation.description();
        if (description == null || description.isBlank()) {
            throw new MCPKitError(
                    ErrorCodes.CORE_MISSING_DESCRIPTION,
                    "@McpTool on method '" + method.getName() + "' must have a non-blank description"
            );
        }

        // Derive tool name
        String name = toolAnnotation.name();
        if (name == null || name.isBlank()) {
            name = toSnakeCase(method.getName());
        }

        // Build input_schema
        JSONObject inputSchema = buildInputSchema(method);

        // Tags
        List<String> tags = Arrays.asList(toolAnnotation.tags());

        return new ToolDescriptor(name, description, inputSchema, tags);
    }

    /**
     * Converts camelCase to snake_case.
     * e.g. getOrder → get_order, listOrderItems → list_order_items
     */
    public static String toSnakeCase(String camelCase) {
        if (camelCase == null || camelCase.isEmpty()) return camelCase;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < camelCase.length(); i++) {
            char c = camelCase.charAt(i);
            if (Character.isUpperCase(c) && i > 0) {
                sb.append('_');
            }
            sb.append(Character.toLowerCase(c));
        }
        return sb.toString();
    }

    private static JSONObject buildInputSchema(Method method) {
        JSONObject properties = new JSONObject();
        JSONArray required = new JSONArray();

        Parameter[] params = method.getParameters();
        Annotation[][] paramAnnotations = method.getParameterAnnotations();

        for (int i = 0; i < params.length; i++) {
            Parameter param = params[i];
            Annotation[] annotations = paramAnnotations[i];

            // Skip @McpInject parameters
            boolean isInjected = hasAnnotation(annotations, McpInject.class);
            if (isInjected) continue;

            // Find @McpParam
            McpParam mcpParam = findAnnotation(annotations, McpParam.class);
            if (mcpParam == null) continue; // skip unannotated params

            String paramName = mcpParam.value();
            JSONObject propSchema = buildParamSchema(param, annotations, mcpParam);
            properties.put(paramName, propSchema);

            // Determine if required
            boolean isOptional = param.getType().equals(Optional.class)
                    || hasAnnotation(annotations, Null.class);
            boolean hasNotNull = hasAnnotation(annotations, NotNull.class)
                    || hasAnnotation(annotations, NotBlank.class)
                    || hasAnnotation(annotations, NotEmpty.class);
            boolean isPrimitive = param.getType().isPrimitive();

            // A parameter is required if: primitive, has @NotNull/@NotBlank/@NotEmpty,
            // or is not optional AND has no default value configured (sentinel \u0000 means no default)
            boolean hasDefault = !"\u0000".equals(mcpParam.defaultValue());
            if (isPrimitive || hasNotNull || (!isOptional && !hasDefault)) {
                required.put(paramName);
            }
        }

        JSONObject schema = new JSONObject();
        schema.put("type", "object");
        schema.put("properties", properties);
        schema.put("required", required);
        return schema;
    }

    private static JSONObject buildParamSchema(Parameter param, Annotation[] annotations, McpParam mcpParam) {
        JSONObject schema = new JSONObject();

        // Type mapping
        Class<?> type = param.getType();
        if (type.equals(Optional.class)) {
            schema.put("type", "string"); // simplified; real impl would inspect generic type
        } else if (type == int.class || type == Integer.class
                || type == long.class || type == Long.class) {
            schema.put("type", "integer");
        } else if (type == double.class || type == Double.class
                || type == float.class || type == Float.class) {
            schema.put("type", "number");
        } else if (type == boolean.class || type == Boolean.class) {
            schema.put("type", "boolean");
        } else {
            schema.put("type", "string");
        }

        // Description
        if (!mcpParam.description().isEmpty()) {
            schema.put("description", mcpParam.description());
        }

        // Default value (sentinel "\u0000" means no default configured)
        if (!"\u0000".equals(mcpParam.defaultValue())) {
            schema.put("default", mcpParam.defaultValue());
        }

        // BV constraint annotations → JSON Schema
        for (Annotation ann : annotations) {
            if (ann instanceof Pattern p) {
                schema.put("pattern", p.regexp());
            } else if (ann instanceof Size s) {
                if (s.min() > 0) schema.put("minLength", s.min());
                if (s.max() < Integer.MAX_VALUE) schema.put("maxLength", s.max());
            } else if (ann instanceof Min m) {
                schema.put("minimum", m.value());
            } else if (ann instanceof Max m) {
                schema.put("maximum", m.value());
            } else if (ann instanceof NotBlank) {
                schema.put("minLength", 1);
            }
        }

        return schema;
    }

    private static boolean hasAnnotation(Annotation[] annotations, Class<? extends Annotation> type) {
        for (Annotation a : annotations) {
            if (type.isInstance(a)) return true;
        }
        return false;
    }

    @SuppressWarnings("unchecked")
    private static <T extends Annotation> T findAnnotation(Annotation[] annotations, Class<T> type) {
        for (Annotation a : annotations) {
            if (type.isInstance(a)) return (T) a;
        }
        return null;
    }
}
