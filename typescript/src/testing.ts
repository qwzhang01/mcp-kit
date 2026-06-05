import "reflect-metadata";
import { z } from "zod";
import type { McpApplication } from "./application.js";
import { ErrorCodes, MCPKitError } from "./errors.js";
import { getInjectableParams, paramSchemaRegistry } from "./decorators.js";
import type { ToolContext, UserPrincipal } from "./types.js";
import { createToolContext } from "./types.js";
import { SimpleContainer } from "./container.js";
import {
  MiddlewarePipeline,
  ValidationMiddleware,
  type Middleware,
} from "./middleware.js";
import type { Token } from "./container.js";

// ─── McpTestContext ───────────────────────────────────────────────────────────

/**
 * Test context for directly invoking MCP tools without a Transport layer.
 * Supports mock injection, user identity simulation, and middleware tracing.
 *
 * @example
 * ```ts
 * const ctx = McpTestContext.withApp(app);
 * ctx.mock(OrderRepository, mockRepo);
 * const result = await ctx.callTool("get_order", { orderId: "O1234567890" });
 * ```
 */
export class McpTestContext {
  private readonly app: McpApplication;
  private readonly container: SimpleContainer;
  private readonly extraMiddlewares: Middleware[] = [];
  private _currentUser?: UserPrincipal;

  /** Middleware names from the last callTool() invocation */
  middlewareTrace: string[] = [];

  private constructor(app: McpApplication) {
    this.app = app;
    // Create an isolated child container for this test context
    this.container = new SimpleContainer();
  }

  /**
   * Create a McpTestContext from a configured McpApplication.
   */
  static withApp(app: McpApplication): McpTestContext {
    return new McpTestContext(app);
  }

  /**
   * Override a dependency in this test context's container.
   * Does not affect other test contexts or the application's container.
   */
  mock<T>(token: Token, instance: T): this {
    this.container.register(token, () => instance);
    return this;
  }

  /**
   * Set the caller identity for subsequent callTool() invocations.
   */
  asUser(principal: UserPrincipal): this {
    this._currentUser = principal;
    return this;
  }

  /**
   * Directly invoke a registered tool by name, bypassing Transport.
   * Runs the full middleware pipeline.
   */
  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const descriptor = this.app.getToolDescriptor(name);
    // getToolDescriptor throws TOOL_NOT_FOUND if not registered

    // Get the tool function via the app's internal map
    // We access the private map via a type cast for testing purposes
    const toolFunctions = (
      this.app as unknown as { toolFunctions: Map<string, Function> } // eslint-disable-line @typescript-eslint/no-unsafe-function-type
    ).toolFunctions;

    const fn = toolFunctions.get(name);
    if (!fn) {
      throw new MCPKitError(
        ErrorCodes.TOOL_NOT_FOUND,
        `Tool "${name}" function not found`
      );
    }

    const ctx: ToolContext = createToolContext(descriptor, args, this._currentUser);

    // Build middleware list: app middlewares + validation + extra
    const appMiddlewareRegistry = (
      this.app as unknown as { middlewareRegistry: { getAll(): Middleware[] } }
    ).middlewareRegistry;

    const toolSchemas = (
      this.app as unknown as { toolSchemas: Map<string, z.ZodObject<z.ZodRawShape>> }
    ).toolSchemas;

    const allMiddlewares: Middleware[] = [
      ...appMiddlewareRegistry.getAll(),
      new ValidationMiddleware(toolSchemas),
      ...this.extraMiddlewares,
    ];

    const pipeline = new MiddlewarePipeline(allMiddlewares);
    this.middlewareTrace = pipeline.getMiddlewareNames();

    return pipeline.execute(ctx, async (toolCtx) => {
      return this._invokeToolFunction(fn, toolCtx);
    });
  }

  /**
   * Invoke the tool function, resolving @Inject parameters from the test container
   * (with fallback to the app's container).
   */
  private async _invokeToolFunction(
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
    fn: Function,
    ctx: ToolContext
  ): Promise<unknown> {
    const injectMetas = getInjectableParams(fn);
    const injectIndices = new Map(injectMetas.map((m) => [m.index, m.token]));

    const paramNames = Object.keys(ctx.tool.input_schema.properties);
    const totalParams = paramNames.length + injectMetas.length;
    const fnArgs: unknown[] = new Array(totalParams).fill(undefined);

    // Build a merged container: test overrides take priority
    const appContainer = (
      this.app as unknown as { container: SimpleContainer }
    ).container;

    let paramIdx = 0;
    for (let i = 0; i < totalParams; i++) {
      if (injectIndices.has(i)) {
        const token = injectIndices.get(i)!;
        // Test container takes priority over app container
        if (this.container.has(token)) {
          fnArgs[i] = this.container.resolve(token);
        } else {
          fnArgs[i] = appContainer.resolve(token);
        }
      } else {
        fnArgs[i] = ctx.args[paramNames[paramIdx]];
        paramIdx++;
      }
    }

    return fn(...fnArgs);
  }
}
