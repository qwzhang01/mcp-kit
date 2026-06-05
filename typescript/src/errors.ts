/**
 * Error codes for mcp-kit framework.
 */
export const ErrorCodes = {
  // Core errors
  TOOL_NAME_CONFLICT: "MCPKIT-CORE-001",
  TOOL_DESCRIPTION_MISSING: "MCPKIT-CORE-002",
  DEPENDENCY_NOT_REGISTERED: "MCPKIT-CORE-003",
  TOOL_NOT_FOUND: "MCPKIT-CORE-004",
  TOOLS_CLASS_NOT_MARKED: "MCPKIT-CORE-005",
  // Config errors
  CONFIG_FILE_NOT_FOUND: "MCPKIT-CFG-001",
  MODULE_PATH_INVALID: "MCPKIT-CFG-002",
  EXPORT_NOT_FOUND: "MCPKIT-CFG-003",
  MIDDLEWARE_INIT_FAILED: "MCPKIT-CFG-004",
  // Validation errors
  VALIDATION_FAILED: "MCPKIT-VAL-001",
  // Authentication & Authorization errors (Module 5)
  AUTH_FAILED: "MCPKIT-AUTH-001",
  AUTH_FORBIDDEN: "MCPKIT-AUTH-002",
  AUTH_TOKEN_EXPIRED: "MCPKIT-AUTH-003",
  AUTH_INVALID_TOKEN: "MCPKIT-AUTH-004",
  // Rate limiting errors (Module 6)
  RATE_LIMIT_EXCEEDED: "MCPKIT-RATE-001",
  QUOTA_EXCEEDED: "MCPKIT-RATE-002",
  CIRCUIT_OPEN: "MCPKIT-RATE-003",
  // Sandbox & Safety errors (Module 10)
  TIMEOUT_EXCEEDED: "MCPKIT-SBX-001",
  CONCURRENCY_EXCEEDED: "MCPKIT-SBX-002",
  OUTPUT_TOO_LARGE: "MCPKIT-SBX-003",
  INPUT_TOO_LARGE: "MCPKIT-SBX-004",
  DUPLICATE_REQUEST: "MCPKIT-SBX-005",
  READ_ONLY_VIOLATION: "MCPKIT-SBX-006",
  // Deploy config errors
  ENV_VAR_REQUIRED: "MCPKIT-CFG-005",
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/**
 * Base error class for all mcp-kit errors.
 */
export class MCPKitError extends Error {
  public readonly code: ErrorCode;
  public readonly details?: unknown;
  public override readonly cause?: Error;

  constructor(
    code: ErrorCode,
    message: string,
    options?: { cause?: Error; details?: unknown }
  ) {
    super(message);
    this.name = "MCPKitError";
    this.code = code;
    this.cause = options?.cause;
    this.details = options?.details;

    // Maintain proper prototype chain
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Convert MCPKitError to MCP JSONRPCError data format.
 * MCP protocol uses JSON-RPC error code -32602 for invalid params (validation),
 * -32603 for internal errors.
 */
export function toJSONRPCError(err: MCPKitError): {
  code: number;
  message: string;
  data: { code: string; details?: unknown };
} {
  const rpcCode = err.code === ErrorCodes.VALIDATION_FAILED ? -32602 : -32603;
  return {
    code: rpcCode,
    message: err.message,
    data: {
      code: err.code,
      ...(err.details !== undefined ? { details: err.details } : {}),
    },
  };
}
