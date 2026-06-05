package io.mcpkit.types;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Context object passed through the entire middleware chain and into the tool method.
 *
 * <p>Contains:
 * <ul>
 *   <li>{@code traceId} - unique ID per invocation (UUID)</li>
 *   <li>{@code tool} - the ToolDescriptor for the invoked tool</li>
 *   <li>{@code args} - parsed input arguments (mutable, middleware may transform)</li>
 *   <li>{@code user} - optional authenticated caller</li>
 *   <li>{@code attributes} - shared key-value store for middleware communication</li>
 * </ul>
 */
public class ToolContext {

    private final String traceId;
    private final ToolDescriptor tool;
    private final Map<String, Object> args;
    private UserPrincipal user;
    private final Map<String, Object> attributes;

    public ToolContext(String traceId, ToolDescriptor tool, Map<String, Object> args, UserPrincipal user) {
        this.traceId = traceId;
        this.tool = tool;
        this.args = new HashMap<>(args != null ? args : Map.of());
        this.user = user;
        this.attributes = new HashMap<>();
    }

    /** Factory method that generates a random UUID traceId. */
    public static ToolContext create(ToolDescriptor tool, Map<String, Object> args) {
        return new ToolContext(UUID.randomUUID().toString(), tool, args, null);
    }

    /** Factory method with explicit user principal. */
    public static ToolContext create(ToolDescriptor tool, Map<String, Object> args, UserPrincipal user) {
        return new ToolContext(UUID.randomUUID().toString(), tool, args, user);
    }

    public String getTraceId() {
        return traceId;
    }

    public ToolDescriptor getTool() {
        return tool;
    }

    public Map<String, Object> getArgs() {
        return args;
    }

    public UserPrincipal getUser() {
        return user;
    }

    public void setUser(UserPrincipal user) {
        this.user = user;
    }

    public Map<String, Object> getAttributes() {
        return attributes;
    }

    @SuppressWarnings("unchecked")
    public <T> T getAttribute(String key) {
        return (T) attributes.get(key);
    }

    public void setAttribute(String key, Object value) {
        attributes.put(key, value);
    }
}
