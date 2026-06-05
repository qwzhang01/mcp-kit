package io.mcpkit.validation;

import io.mcpkit.annotation.McpInject;
import io.mcpkit.annotation.McpParam;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import io.mcpkit.middleware.Middleware;
import io.mcpkit.middleware.MiddlewareChain;
import io.mcpkit.types.ToolContext;
import jakarta.validation.constraints.*;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.*;
import java.util.regex.PatternSyntaxException;

/**
 * Built-in middleware that validates tool input parameters.
 *
 * <p>Order: 100 (runs before custom middleware with higher order values).
 *
 * <p>On validation failure, throws {@link MCPKitError} with code {@code MCPKIT-VAL-001}.
 * On success, performs type coercion (e.g. "42" → 42 for int parameters) and
 * fills in default values from {@code @McpParam(defaultValue = "...")}.
 */
public class ValidationMiddleware implements Middleware {

    private static final int ORDER = 100;

    private final Method method;

    public ValidationMiddleware(Method method) {
        this.method = method;
    }

    @Override
    public int getOrder() {
        return ORDER;
    }

    @Override
    public String getName() {
        return "validation";
    }

    @Override
    public Object execute(ToolContext ctx, MiddlewareChain next) throws Exception {
        Map<String, Object> args = ctx.getArgs();
        Parameter[] params = method.getParameters();
        Annotation[][] paramAnnotations = method.getParameterAnnotations();

        List<Map<String, Object>> violations = new ArrayList<>();

        for (int i = 0; i < params.length; i++) {
            Parameter param = params[i];
            Annotation[] annotations = paramAnnotations[i];

            // Skip injected params
            if (hasAnnotation(annotations, McpInject.class)) continue;

            McpParam mcpParam = findAnnotation(annotations, McpParam.class);
            if (mcpParam == null) continue;

            String paramName = mcpParam.value();
            Object value = args.get(paramName);

            // Apply default value if absent (sentinel "\u0000" means no default configured)
            if (value == null && !"\u0000".equals(mcpParam.defaultValue())) {
                value = mcpParam.defaultValue();
                args.put(paramName, value);
            }

            // Check required (NotNull / NotBlank / NotEmpty / primitive)
            boolean isRequired = param.getType().isPrimitive()
                    || hasAnnotation(annotations, NotNull.class)
                    || hasAnnotation(annotations, NotBlank.class)
                    || hasAnnotation(annotations, NotEmpty.class);

            if (isRequired && value == null) {
                Map<String, Object> v = new HashMap<>();
                v.put("field", paramName);
                v.put("message", "must not be null");
                v.put("constraint", "NotNull");
                violations.add(v);
                continue;
            }

            if (value == null) continue; // optional, skip

            // Type coercion
            Object coerced;
            try {
                coerced = coerce(value, param.getType());
                args.put(paramName, coerced);
            } catch (Exception e) {
                Map<String, Object> v = new HashMap<>();
                v.put("field", paramName);
                v.put("message", "cannot convert '" + value + "' to " + param.getType().getSimpleName());
                v.put("constraint", "Type");
                violations.add(v);
                continue;
            }

            // Inline BV constraint checks
            violations.addAll(checkConstraints(paramName, coerced, annotations));
        }

        if (!violations.isEmpty()) {
            throw new MCPKitError(
                    ErrorCodes.VAL_CONSTRAINT_VIOLATION,
                    "Parameter validation failed: " + violations.size() + " violation(s)",
                    violations
            );
        }

        return next.execute();
    }

    private List<Map<String, Object>> checkConstraints(String paramName, Object value, Annotation[] annotations) {
        List<Map<String, Object>> violations = new ArrayList<>();
        String strValue = value != null ? value.toString() : null;

        for (Annotation ann : annotations) {
            if (ann instanceof NotBlank && (strValue == null || strValue.isBlank())) {
                violations.add(violation(paramName, "must not be blank", "NotBlank"));
            } else if (ann instanceof NotEmpty && (strValue == null || strValue.isEmpty())) {
                violations.add(violation(paramName, "must not be empty", "NotEmpty"));
            } else if (ann instanceof Pattern p && strValue != null) {
                if (!strValue.matches(p.regexp())) {
                    violations.add(violation(paramName,
                            "must match '" + p.regexp() + "'", "Pattern"));
                }
            } else if (ann instanceof Size s && strValue != null) {
                int len = strValue.length();
                if (len < s.min()) {
                    violations.add(violation(paramName,
                            "size must be >= " + s.min(), "Size"));
                }
                if (s.max() < Integer.MAX_VALUE && len > s.max()) {
                    violations.add(violation(paramName,
                            "size must be <= " + s.max(), "Size"));
                }
            } else if (ann instanceof Min m && value instanceof Number n) {
                if (n.longValue() < m.value()) {
                    violations.add(violation(paramName,
                            "must be >= " + m.value(), "Min"));
                }
            } else if (ann instanceof Max m && value instanceof Number n) {
                if (n.longValue() > m.value()) {
                    violations.add(violation(paramName,
                            "must be <= " + m.value(), "Max"));
                }
            }
        }
        return violations;
    }

    private Map<String, Object> violation(String field, String message, String constraint) {
        Map<String, Object> v = new HashMap<>();
        v.put("field", field);
        v.put("message", message);
        v.put("constraint", constraint);
        return v;
    }

    private Object coerce(Object value, Class<?> targetType) {
        if (value == null) return null;
        if (targetType.isInstance(value)) return value;

        String str = value.toString();
        if (targetType == int.class || targetType == Integer.class) return Integer.parseInt(str);
        if (targetType == long.class || targetType == Long.class) return Long.parseLong(str);
        if (targetType == double.class || targetType == Double.class) return Double.parseDouble(str);
        if (targetType == float.class || targetType == Float.class) return Float.parseFloat(str);
        if (targetType == boolean.class || targetType == Boolean.class) return Boolean.parseBoolean(str);
        return str;
    }

    private boolean hasAnnotation(Annotation[] annotations, Class<? extends Annotation> type) {
        for (Annotation a : annotations) {
            if (type.isInstance(a)) return true;
        }
        return false;
    }

    @SuppressWarnings("unchecked")
    private <T extends Annotation> T findAnnotation(Annotation[] annotations, Class<T> type) {
        for (Annotation a : annotations) {
            if (type.isInstance(a)) return (T) a;
        }
        return null;
    }
}
