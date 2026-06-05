package io.mcpkit.errors;

/**
 * Error code constants for mcp-kit.
 * Aligned with the TypeScript implementation to ensure cross-language consistency.
 *
 * <p>Format: MCPKIT-{DOMAIN}-{NUMBER}
 * <ul>
 *   <li>CORE: Application lifecycle and tool registration errors</li>
 *   <li>CFG:  Configuration loading errors</li>
 *   <li>VAL:  Parameter validation errors</li>
 * </ul>
 */
public final class ErrorCodes {

    private ErrorCodes() {}

    // ── CORE errors ──────────────────────────────────────────────────────────

    /** Duplicate tool name registered. */
    public static final String CORE_DUPLICATE_TOOL = "MCPKIT-CORE-001";

    /** @McpTool annotation missing required 'description' field. */
    public static final String CORE_MISSING_DESCRIPTION = "MCPKIT-CORE-002";

    /** @McpInject dependency not registered in the container. */
    public static final String CORE_DEPENDENCY_NOT_FOUND = "MCPKIT-CORE-003";

    /** Tool not found when calling callTool(). */
    public static final String CORE_TOOL_NOT_FOUND = "MCPKIT-CORE-004";

    // ── CFG errors ───────────────────────────────────────────────────────────

    /** Configuration file not found at the specified path. */
    public static final String CFG_FILE_NOT_FOUND = "MCPKIT-CFG-001";

    // ── VAL errors ───────────────────────────────────────────────────────────

    /** Parameter validation failed (Jakarta Bean Validation constraint violation). */
    public static final String VAL_CONSTRAINT_VIOLATION = "MCPKIT-VAL-001";
}
