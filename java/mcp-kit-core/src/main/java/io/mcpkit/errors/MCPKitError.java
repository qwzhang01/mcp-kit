package io.mcpkit.errors;

import java.util.List;
import java.util.Map;

/**
 * mcp-kit core exception.
 * Carries a structured error code (e.g. MCPKIT-CORE-001) aligned with the
 * TypeScript implementation so that error codes are consistent across languages.
 */
public class MCPKitError extends RuntimeException {

    private final String code;
    private final List<Map<String, Object>> details;

    public MCPKitError(String code, String message) {
        super(message);
        this.code = code;
        this.details = List.of();
    }

    public MCPKitError(String code, String message, List<Map<String, Object>> details) {
        super(message);
        this.code = code;
        this.details = details != null ? List.copyOf(details) : List.of();
    }

    public MCPKitError(String code, String message, Throwable cause) {
        super(message, cause);
        this.code = code;
        this.details = List.of();
    }

    public MCPKitError(String code, String message, List<Map<String, Object>> details, Throwable cause) {
        super(message, cause);
        this.code = code;
        this.details = details != null ? List.copyOf(details) : List.of();
    }

    public String getCode() {
        return code;
    }

    public List<Map<String, Object>> getDetails() {
        return details;
    }

    @Override
    public String toString() {
        return "MCPKitError{code='" + code + "', message='" + getMessage() + "', details=" + details + "}";
    }
}
