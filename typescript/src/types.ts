import type { JsonSchema7Type } from "zod-to-json-schema";

/**
 * Describes a registered MCP Tool, aligned with architecture doc §4.2.
 */
export interface ToolDescriptor {
  /** Tool name in snake_case, used as MCP tool identifier */
  name: string;
  /** Human-readable description shown to LLM */
  description: string;
  /** JSON Schema (draft-07) for the tool's input parameters */
  input_schema: {
    type: "object";
    properties: Record<string, JsonSchema7Type>;
    required?: string[];
    additionalProperties?: boolean;
  };
  /** Optional tags for categorization */
  tags?: string[];
}

/**
 * User/caller principal attached to a tool invocation.
 */
export interface UserPrincipal {
  id: string;
  roles?: string[];
  [key: string]: unknown;
}

/**
 * Context object passed through the entire middleware chain and into the tool function.
 */
export interface ToolContext {
  /** Globally unique trace ID for this invocation */
  traceId: string;
  /** Descriptor of the tool being invoked */
  tool: ToolDescriptor;
  /** Parsed and validated arguments (may be mutated by ValidationMiddleware) */
  args: Record<string, unknown>;
  /** Optional caller identity */
  user?: UserPrincipal;
  /** Shared key-value store for middleware communication */
  attributes: Map<string, unknown>;
}

/**
 * Factory function to create a new ToolContext with a unique traceId.
 */
export function createToolContext(
  tool: ToolDescriptor,
  args: Record<string, unknown>,
  user?: UserPrincipal
): ToolContext {
  return {
    traceId: crypto.randomUUID(),
    tool,
    args,
    user,
    attributes: new Map(),
  };
}
