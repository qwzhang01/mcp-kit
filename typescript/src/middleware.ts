import { z } from "zod";
import type { ToolContext } from "./types.js";
import { ErrorCodes, MCPKitError } from "./errors.js";

// ─── Middleware interface ──────────────────────────────────────────────────────

/**
 * Lifecycle hooks for middleware initialization and teardown.
 * Implement these to run logic when the application starts/stops.
 */
export interface MiddlewareLifecycle {
  /** Called once during application startup, before any requests are handled. */
  onInit?(): void | Promise<void>;
  /** Called when the application is fully ready to serve requests. */
  onReady?(): void | Promise<void>;
  /** Called during graceful shutdown, before the server closes. */
  onShutdown?(): void | Promise<void>;
}

/**
 * Metadata attached to a middleware, used for filtering and tracing.
 */
export interface MiddlewareMetadata {
  /** Human-readable name for tracing/debugging */
  name?: string;
  /** Execution order: lower = outer layer, higher = inner layer */
  order: number;
  /** Optional tags for categorization (e.g., "security", "observability") */
  tags?: string[];
  /**
   * Optional tool name filter. If provided, this middleware only runs for the listed tools.
   * If omitted, the middleware runs for all tools.
   */
  toolFilter?: string[];
}

/**
 * Middleware interface for the onion-model pipeline.
 * Lower `order` values execute first (outermost layer).
 *
 * Optionally implement {@link MiddlewareLifecycle} for init/ready/shutdown hooks.
 */
export interface Middleware extends MiddlewareMetadata, Partial<MiddlewareLifecycle> {
  /**
   * Execute middleware logic.
   * Call `next()` to proceed to the next middleware/tool.
   * Wrap `next()` in try/catch to handle errors from inner layers.
   */
  execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown>;
}

// ─── Tool-level middleware metadata (for @Tool decorator extension) ───────────

/**
 * Symbol key for storing per-tool middleware configuration on a function.
 * Used by decorators like @RequireAuth, @RateLimit, @AuditLog, @Timeout, etc.
 */
export const TOOL_MIDDLEWARE_META_KEY = Symbol("mcp-kit:tool-middleware-meta");

/**
 * Per-tool middleware configuration attached via decorators.
 */
export interface ToolMiddlewareMeta {
  /** Authentication/authorization requirements */
  auth?: {
    scopes?: string[];
    roles?: string[];
    policy?: string;
    rowFilter?: Record<string, unknown>;
  };
  /** Rate limiting configuration */
  rateLimit?: Array<{
    perMinute?: number;
    perHour?: number;
    perDay?: number;
    scope?: "global" | "user" | "tenant" | "tool" | "ip";
    algorithm?: "token-bucket" | "leaky-bucket" | "sliding-window";
  }>;
  /** Quota configuration */
  quota?: {
    perDay?: number;
    perMonth?: number;
    scope?: "user" | "tenant";
  };
  /** Audit log configuration */
  audit?: {
    level?: "DEBUG" | "INFO" | "WARN" | "ERROR";
    sensitiveFields?: string[];
    includeResult?: boolean;
    includeArgs?: boolean;
  };
  /** Sandbox/safety configuration */
  sandbox?: {
    timeout?: string;
    maxConcurrency?: number;
    idempotencyKey?: string;
    readOnly?: boolean;
    maxOutputBytes?: number;
    maxInputBytes?: number;
  };
}

/**
 * Get the per-tool middleware metadata from a decorated function.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export function getToolMiddlewareMeta(fn: Function): ToolMiddlewareMeta {
  return (Reflect.getMetadata(TOOL_MIDDLEWARE_META_KEY, fn) as ToolMiddlewareMeta) ?? {};
}

/**
 * Merge new middleware metadata into the existing per-tool metadata.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export function mergeToolMiddlewareMeta(fn: Function, patch: Partial<ToolMiddlewareMeta>): void {
  const existing = getToolMiddlewareMeta(fn);
  Reflect.defineMetadata(TOOL_MIDDLEWARE_META_KEY, { ...existing, ...patch }, fn);
}

// ─── MiddlewarePipeline ───────────────────────────────────────────────────────

/**
 * Composes an array of middlewares into an onion-model call chain.
 * Middlewares are sorted by `order` ascending (lower = outermost).
 *
 * Supports per-tool filtering via {@link MiddlewareMetadata.toolFilter}.
 */
export class MiddlewarePipeline {
  private readonly middlewares: Middleware[];

  constructor(middlewares: Middleware[]) {
    // Sort ascending: lower order = outer layer
    this.middlewares = [...middlewares].sort((a, b) => a.order - b.order);
  }

  /**
   * Execute the pipeline with the given context and final handler.
   * Middlewares with a `toolFilter` that doesn't include the current tool are skipped.
   *
   * @param ctx - The tool context
   * @param handler - The actual tool function to call at the center of the onion
   */
  async execute(
    ctx: ToolContext,
    handler: (ctx: ToolContext) => Promise<unknown>
  ): Promise<unknown> {
    // Filter middlewares: skip those whose toolFilter doesn't include this tool
    const applicable = this.middlewares.filter(
      (m) => !m.toolFilter || m.toolFilter.includes(ctx.tool.name)
    );
    const chain = this.compose(applicable, handler);
    return chain(ctx);
  }

  private compose(
    middlewares: Middleware[],
    handler: (ctx: ToolContext) => Promise<unknown>
  ): (ctx: ToolContext) => Promise<unknown> {
    return function dispatch(ctx: ToolContext): Promise<unknown> {
      let index = -1;

      function next(i: number): Promise<unknown> {
        if (i <= index) {
          return Promise.reject(new Error("next() called multiple times"));
        }
        index = i;

        if (i === middlewares.length) {
          return handler(ctx);
        }

        const middleware = middlewares[i];
        return Promise.resolve(
          middleware.execute(ctx, () => next(i + 1))
        );
      }

      return next(0);
    };
  }

  /**
   * Get the ordered list of middleware names (for tracing).
   */
  getMiddlewareNames(): string[] {
    return this.middlewares.map((m) => m.name ?? `middleware[${m.order}]`);
  }
}

// ─── MiddlewareRegistry ───────────────────────────────────────────────────────

/**
 * Registry that manages middleware lifecycle (init/ready/shutdown).
 * Used by McpApplication to coordinate lifecycle across all registered middlewares.
 */
export class MiddlewareRegistry {
  private readonly middlewares: Middleware[] = [];

  add(middleware: Middleware): void {
    this.middlewares.push(middleware);
  }

  getAll(): Middleware[] {
    return [...this.middlewares];
  }

  async runInit(): Promise<void> {
    for (const m of this.middlewares) {
      if (m.onInit) {
        await m.onInit();
      }
    }
  }

  async runReady(): Promise<void> {
    for (const m of this.middlewares) {
      if (m.onReady) {
        await m.onReady();
      }
    }
  }

  async runShutdown(): Promise<void> {
    for (const m of this.middlewares) {
      if (m.onShutdown) {
        await m.onShutdown();
      }
    }
  }
}

// ─── Built-in: ValidationMiddleware ──────────────────────────────────────────

/**
 * Built-in middleware that validates tool arguments against the tool's zod schema.
 * Runs at order=100 (before most custom middlewares).
 *
 * On success: replaces ctx.args with the zod-parsed output (includes defaults, coercion).
 * On failure: throws MCPKitError with code MCPKIT-VAL-001.
 */
export class ValidationMiddleware implements Middleware {
  readonly order = 100;
  readonly name = "ValidationMiddleware";
  readonly tags = ["validation"];

  /**
   * The schema registry maps tool names to their combined zod object schema.
   */
  private readonly schemas: Map<string, z.ZodObject<z.ZodRawShape>>;

  constructor(schemas: Map<string, z.ZodObject<z.ZodRawShape>>) {
    this.schemas = schemas;
  }

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const schema = this.schemas.get(ctx.tool.name);

    if (schema) {
      const result = schema.safeParse(ctx.args);
      if (!result.success) {
        throw new MCPKitError(
          ErrorCodes.VALIDATION_FAILED,
          `Validation failed for tool "${ctx.tool.name}": ${result.error.message}`,
          { details: { issues: result.error.issues } }
        );
      }
      // Replace args with parsed output (includes defaults, coercion)
      ctx.args = result.data as Record<string, unknown>;
    }

    return next();
  }
}
