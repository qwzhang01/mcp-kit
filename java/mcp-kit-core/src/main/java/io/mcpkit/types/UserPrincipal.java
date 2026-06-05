package io.mcpkit.types;

import java.util.List;

/**
 * Represents the authenticated caller of a tool invocation.
 * Used by McpTestContext.asUser() and auth middleware.
 */
public record UserPrincipal(
        String id,
        List<String> roles
) {
    public UserPrincipal {
        if (id == null || id.isBlank()) {
            throw new IllegalArgumentException("UserPrincipal.id must not be blank");
        }
        roles = roles != null ? List.copyOf(roles) : List.of();
    }

    /** Convenience constructor with no roles. */
    public UserPrincipal(String id) {
        this(id, List.of());
    }

    public boolean hasRole(String role) {
        return roles.contains(role);
    }
}
