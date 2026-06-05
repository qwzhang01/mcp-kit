import "reflect-metadata";
import { z } from "zod";
import { Tool, Param, Inject } from "./decorators.js";
import type { ToolOptions, ParamOptions } from "./decorators.js";
import { ErrorCodes, MCPKitError } from "./errors.js";

// ─── Metadata keys ────────────────────────────────────────────────────────────

export const TOOLS_CLASS_META_KEY = Symbol("mcp-kit:tools-class");

// ─── Class Decorators ─────────────────────────────────────────────────────────

/**
 * Marks a class as an MCP Tools container.
 * Methods within the class can be decorated with @McpTool() to register them as tools.
 *
 * @example
 * ```ts
 * @McpTools()
 * class OrderTools {
 *   @McpTool({ description: "Get an order by ID" })
 *   async getOrder(@McpParam(z.string()) id: string) {
 *     return { id };
 *   }
 * }
 *
 * const app = new McpApplication("order-service");
 * app.registerTools(OrderTools);
 * ```
 */
export function McpTools() {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function): void {
    Reflect.defineMetadata(TOOLS_CLASS_META_KEY, true, target);
  };
}

/**
 * Marks a class method as an MCP Tool.
 * Alias for @Tool() — uses the same metadata key, compatible with buildToolDescriptor.
 *
 * @example
 * ```ts
 * @McpTool({ description: "Echo a message" })
 * async echo(@McpParam(z.string()) msg: string) {
 *   return `echo: ${msg}`;
 * }
 * ```
 */
export function McpTool(options: ToolOptions) {
  return Tool(options);
}

/**
 * Marks a method parameter as an MCP Tool input parameter with a zod schema.
 * Alias for @Param() — parameters decorated with @McpParam will appear in the tool's input_schema.
 *
 * @example
 * ```ts
 * async getOrder(@McpParam(z.string(), { description: "Order ID" }) id: string) { ... }
 * ```
 */
export function McpParam(schema: z.ZodTypeAny, options?: ParamOptions) {
  return Param(schema, options);
}

/**
 * Marks a method parameter as a dependency injection target.
 * Alias for @Inject() — parameters decorated with @McpInject will NOT appear in input_schema.
 *
 * @example
 * ```ts
 * async getOrder(
 *   @McpParam(z.string()) id: string,
 *   @McpInject() repo: OrderRepository
 * ) { ... }
 * ```
 */
export function McpInject() {
  return Inject();
}

/**
 * Check if a class is decorated with @McpTools().
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export function isToolsClass(cls: Function): boolean {
  return Reflect.hasOwnMetadata(TOOLS_CLASS_META_KEY, cls);
}

export type { ToolOptions, ParamOptions };
