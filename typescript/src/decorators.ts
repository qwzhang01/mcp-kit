import "reflect-metadata";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { ToolDescriptor } from "./types.js";
import { ErrorCodes, MCPKitError } from "./errors.js";

// ─── Metadata keys ────────────────────────────────────────────────────────────

const TOOL_META_KEY = Symbol("mcp-kit:tool");
const PARAM_META_KEY = Symbol("mcp-kit:params");
const INJECT_META_KEY = Symbol("mcp-kit:inject");

// ─── Module-level schema registry ────────────────────────────────────────────

/**
 * Side-channel registry: maps tool function → list of { index, schema }.
 * Populated by @Param, read by McpApplication to build ValidationMiddleware schemas.
 */
export const paramSchemaRegistry = new Map<
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  Function,
  Array<{ index: number; schema: z.ZodTypeAny }>
>();

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ToolOptions {
  /** Explicit tool name (snake_case). Defaults to camelCase→snake_case of function name. */
  name?: string;
  /** Required: human-readable description shown to LLM */
  description: string;
  /** Optional tags for categorization */
  tags?: string[];
}

export interface ParamOptions {
  /** Human-readable description for this parameter */
  description?: string;
}

interface ParamMeta {
  index: number;
  schema: z.ZodTypeAny;
  name: string;
  description?: string;
}

interface InjectMeta {
  index: number;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  token: Function;
}

// ─── Decorators ───────────────────────────────────────────────────────────────

/**
 * Marks an async function as an MCP Tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Echo a message" })
 * async function echo(@Param(z.string()) msg: string) {
 *   return `echo: ${msg}`;
 * }
 * ```
 */
export function Tool(options: ToolOptions) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function): void {
    if (!options.description) {
      throw new MCPKitError(
        ErrorCodes.TOOL_DESCRIPTION_MISSING,
        `@Tool on "${target.name}" is missing required "description"`
      );
    }
    Reflect.defineMetadata(TOOL_META_KEY, options, target);
  };
}

/**
 * Marks a parameter as an MCP Tool input parameter with a zod schema.
 * Parameters decorated with @Param will appear in the tool's input_schema.
 */
export function Param(schema: z.ZodTypeAny, options?: ParamOptions) {
  return function (
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
    target: Function,
    _propertyKey: string | symbol | undefined,
    parameterIndex: number
  ): void {
    const existing: ParamMeta[] =
      Reflect.getOwnMetadata(PARAM_META_KEY, target) ?? [];
    existing.push({
      index: parameterIndex,
      schema,
      name: "", // filled in by buildToolDescriptor via parameter names
      description: options?.description,
    });
    Reflect.defineMetadata(PARAM_META_KEY, existing, target);

    // Also register in module-level schema registry for ValidationMiddleware
    const schemaList = paramSchemaRegistry.get(target) ?? [];
    schemaList.push({ index: parameterIndex, schema });
    paramSchemaRegistry.set(target, schemaList);
  };
}

/**
 * Marks a parameter as a dependency injection target.
 * Parameters decorated with @Inject will NOT appear in the tool's input_schema.
 */
export function Inject() {
  return function (
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
    target: Function,
    _propertyKey: string | symbol | undefined,
    parameterIndex: number
  ): void {
    const paramTypes: unknown[] =
      Reflect.getMetadata("design:paramtypes", target) ?? [];
    const token = paramTypes[parameterIndex] as
      // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
      | Function
      | undefined;

    const existing: InjectMeta[] =
      Reflect.getOwnMetadata(INJECT_META_KEY, target) ?? [];
    existing.push({
      index: parameterIndex,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
      token: token as Function,
    });
    Reflect.defineMetadata(INJECT_META_KEY, existing, target);
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Convert camelCase or PascalCase to snake_case.
 */
export function toSnakeCase(name: string): string {
  return name
    .replace(/([A-Z])/g, "_$1")
    .toLowerCase()
    .replace(/^_/, "");
}

/**
 * Extract parameter names from a function's source code.
 * Works for regular functions and arrow functions.
 */
function extractParamNames(fn: Function): string[] { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  const src = fn.toString();
  // Match function signature: function name(a, b, c) or (a, b, c) => or async methodName(a, b)
  const match =
    src.match(/^(?:async\s+)?function\s*\w*\s*\(([^)]*)\)/) ??
    src.match(/^(?:async\s+)?\(([^)]*)\)\s*=>/) ??
    src.match(/^(?:async\s+)?(\w+)\s*=>/) ??
    src.match(/^(?:async\s+)?\w+\s*\(([^)]*)\)/); // class method: async methodName(a, b)

  if (!match?.[1]) return [];

  return match[1]
    .split(",")
    .map((p) => p.trim().split(/[=:]/)[0].trim())
    .filter(Boolean);
}

/**
 * Build a ToolDescriptor from a function decorated with @Tool and @Param.
 */
export function buildToolDescriptor(fn: Function): ToolDescriptor { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  const toolOptions: ToolOptions | undefined = Reflect.getOwnMetadata(
    TOOL_META_KEY,
    fn
  );

  if (!toolOptions) {
    throw new MCPKitError(
      ErrorCodes.TOOL_DESCRIPTION_MISSING,
      `Function "${fn.name}" is not decorated with @Tool`
    );
  }

  const paramMetas: ParamMeta[] =
    Reflect.getOwnMetadata(PARAM_META_KEY, fn) ?? [];
  const injectMetas: InjectMeta[] =
    Reflect.getOwnMetadata(INJECT_META_KEY, fn) ?? [];
  const injectIndices = new Set(injectMetas.map((m) => m.index));

  // Extract parameter names from source
  const paramNames = extractParamNames(fn);

  // Assign names to param metas (sorted by index)
  const sortedParams = [...paramMetas].sort((a, b) => a.index - b.index);
  for (const meta of sortedParams) {
    meta.name = paramNames[meta.index] ?? `param${meta.index}`;
  }

  // Build JSON Schema properties (exclude @Inject params)
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const meta of sortedParams) {
    if (injectIndices.has(meta.index)) continue;

    const jsonSchema = zodToJsonSchema(meta.schema, {
      target: "jsonSchema7",
      $refStrategy: "none",
    }) as Record<string, unknown>;

    // Remove $schema wrapper
    delete jsonSchema["$schema"];

    if (meta.description) {
      jsonSchema["description"] = meta.description;
    }

    properties[meta.name] = jsonSchema;

    // Check if required: not optional and no default
    const isOptional =
      meta.schema instanceof z.ZodOptional ||
      meta.schema instanceof z.ZodDefault;
    if (!isOptional) {
      required.push(meta.name);
    }
  }

  const name = toolOptions.name ?? toSnakeCase(fn.name);

  return {
    name,
    description: toolOptions.description,
    input_schema: {
      type: "object",
      properties: properties as ToolDescriptor["input_schema"]["properties"],
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    ...(toolOptions.tags ? { tags: toolOptions.tags } : {}),
  };
}

/**
 * Get the list of injectable parameters for a tool function.
 */
export function getInjectableParams(fn: Function): InjectMeta[] { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  return Reflect.getOwnMetadata(INJECT_META_KEY, fn) ?? [];
}

/**
 * Check if a function is decorated with @Tool.
 */
export function isToolFunction(fn: Function): boolean { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  return Reflect.hasOwnMetadata(TOOL_META_KEY, fn);
}
