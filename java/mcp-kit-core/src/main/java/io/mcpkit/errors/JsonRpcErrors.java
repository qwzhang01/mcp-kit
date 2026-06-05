package io.mcpkit.errors;

import org.json.JSONObject;

/**
 * Utility for converting MCPKitError to JSON-RPC error format.
 *
 * <p>JSON-RPC error codes:
 * <ul>
 *   <li>-32602 Invalid params (validation errors)</li>
 *   <li>-32603 Internal error (all other errors)</li>
 * </ul>
 */
public final class JsonRpcErrors {

    private JsonRpcErrors() {}

    /**
     * Converts an MCPKitError to a JSON-RPC error JSONObject.
     *
     * @param error the MCPKitError to convert
     * @return JSONObject with { code, message, data: { code, details } }
     */
    public static JSONObject toJsonRpcError(MCPKitError error) {
        int rpcCode = error.getCode().startsWith("MCPKIT-VAL") ? -32602 : -32603;

        JSONObject data = new JSONObject();
        data.put("code", error.getCode());
        data.put("details", error.getDetails());

        JSONObject result = new JSONObject();
        result.put("code", rpcCode);
        result.put("message", error.getMessage());
        result.put("data", data);

        return result;
    }

    /**
     * Converts any Throwable to a JSON-RPC error JSONObject.
     * Non-MCPKitError exceptions are wrapped as internal errors.
     */
    public static JSONObject toJsonRpcError(Throwable t) {
        if (t instanceof MCPKitError mcpError) {
            return toJsonRpcError(mcpError);
        }
        JSONObject data = new JSONObject();
        data.put("code", "MCPKIT-CORE-000");
        data.put("details", t.getMessage() != null ? t.getMessage() : t.getClass().getName());

        JSONObject result = new JSONObject();
        result.put("code", -32603);
        result.put("message", "Internal error: " + t.getMessage());
        result.put("data", data);
        return result;
    }
}
