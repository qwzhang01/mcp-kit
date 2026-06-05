import "reflect-metadata";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import yaml from "js-yaml";
import { ErrorCodes, MCPKitError, toJSONRPCError } from "./errors.js";
import {
  buildToolDescriptor,
  getInjectableParams,
  paramSchemaRegistry,
} from "./decorators.js";
import { isToolsClass } from "./class-decorators.js";
import type { ToolDescriptor, ToolContext } from "./types.js";
import { createToolContext } from "./types.js";
import {
  SimpleContainer,
  getGlobalContainer,
  type Token,
} from "./container.js";
import {
  MiddlewarePipeline,
  MiddlewareRegistry,
  ValidationMiddleware,
  type Middleware,
} from "./middleware.js";
import type { McpYamlConfig } from "./yaml-config.js";
import {
  loadModuleExport,
  resolveTransportConfigs,
  type TransportConfigShorthand,
  type ResolvedTransportConfig,
} from "./yaml-config.js";
import { createMiddlewaresFromConfig } from "./config-middleware-factory.js";
import { resolveEnvPlaceholders } from "./config/env-resolver.js";
import {
  DevToolsManager,
  NOOP_DEVTOOLS,
  type DevToolsOptions,
} from "./devtools.js";
import type { TransportAdapter, RequestContext } from "./transport/types.js";
import { StdioTransportAdapter } from "./transport/stdio-adapter.js";
import { StreamableHttpTransportAdapter } from "./transport/streamable-http-adapter.js";
import { SseTransportAdapter } from "./transport/sse-adapter.js";
import { buildStdioRequestContext, getCurrentRequestContext } from "./transport/request-context.js";

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Integration module lifecycle interface.
 * All M4 integration modules (Browser, MQ, Cache, Vector, LLM, FileSystem)
 * implement this interface to participate in McpApplication lifecycle.
 */
export interface IntegrationModule {
  /** Called during McpApplication.run(), before onReady hooks */
  onInit(): Promise<void>;
  /** Called during McpApplication.shutdown(), after in-flight requests complete */
  onShutdown(): Promise<void>;
}

export interface McpApplicationOptions {
  /** Disable built-in ValidationMiddleware (default: false) */
  disableValidation?: boolean;
  /** Graceful shutdown timeout in ms (default: 30000) */
  shutdownTimeoutMs?: number;
  /**
   * DevTools integration options.
   * When enabled, exposes a local HTTP debug endpoint and collects metrics.
   *
   * @example
   * ```ts
   * new McpApplication("my-service", { devTools: { enabled: true, port: 6789 } })
   * ```
   */
  devTools?: DevToolsOptions | boolean;
}

/** Resolved (non-optional) internal options — excludes devTools which is handled separately */
interface ResolvedOptions {
  disableValidation: boolean;
  shutdownTimeoutMs: number;
}

// ─── McpApplication ───────────────────────────────────────────────────────────

/**
 * Main application class for building MCP servers.
 *
 * @example
 * ```ts
 * const app = new McpApplication("my-service");
 * app.registerTool(myTool);
 * await app.run();
 * ```
 */
export class McpApplication {
  private readonly appName: string;
  private readonly appVersion: string;
  private readonly options: ResolvedOptions;

  // Tool registry
  private readonly tools = new Map<string, ToolDescriptor>();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  private readonly toolFunctions = new Map<string, Function>();
  // Zod schemas per tool (for ValidationMiddleware)
  private readonly toolSchemas = new Map<string, z.ZodObject<z.ZodRawShape>>();

  // IoC container
  private readonly container: SimpleContainer;

  // Middleware registry (manages lifecycle + list)
  private readonly middlewareRegistry = new MiddlewareRegistry();

  // Lifecycle hooks
  private readonly readyHandlers: Array<() => void | Promise<void>> = [];
  private readonly shutdownHandlers: Array<() => void | Promise<void>> = [];

  // Integration modules (M4)
  private readonly integrationModules: IntegrationModule[] = [];

  // Transport adapters (M3)
  private readonly transportAdapters: TransportAdapter[] = [];

  // In-flight request tracking for graceful shutdown
  private inFlightCount = 0;
  private isShuttingDown = false;

  // DevTools
  private readonly devTools: DevToolsManager;

  constructor(name: string, options: McpApplicationOptions = {}, version = "0.1.0") {
    this.appName = name;
    this.appVersion = version;
    this.options = {
      disableValidation: options.disableValidation ?? false,
      shutdownTimeoutMs: options.shutdownTimeoutMs ?? 30_000,
    };
    this.container = new SimpleContainer(getGlobalContainer());

    // Initialize DevTools
    const dtOpts = options.devTools;
    if (dtOpts === true) {
      this.devTools = new DevToolsManager({ enabled: true });
    } else if (dtOpts && typeof dtOpts === "object") {
      this.devTools = new DevToolsManager(dtOpts);
    } else {
      this.devTools = NOOP_DEVTOOLS;
    }
  }

  // ─── Static factory ─────────────────────────────────────────────────────────

  /**
   * Create a McpApplication from a mcp.yaml config file.
   * Supports full configuration including tools, middleware, and container nodes.
   *
   * @example
   * ```yaml
   * app:
   *   name: my-service
   *   version: "1.0.0"
   * tools:
   *   - class: "./dist/tools/order.tools.js#OrderTools"
   *   - function: "./dist/tools/echo.tool.js#echo"
   * middleware:
   *   - class: "./dist/middleware/audit.js#AuditMiddleware"
   * container:
   *   - class: "./dist/repositories/order.repository.js#OrderRepository"
   * ```
   */
  static async fromConfig(
    path: string,
    options: McpApplicationOptions = {}
  ): Promise<McpApplication> {
    if (!existsSync(path)) {
      throw new MCPKitError(
        ErrorCodes.CONFIG_FILE_NOT_FOUND,
        `Config file not found: "${path}"`
      );
    }

    const raw = readFileSync(path, "utf-8");
    const parsed = yaml.load(raw) as McpYamlConfig;

    // Resolve ${VAR} and ${VAR:default} placeholders from environment
    const config = resolveEnvPlaceholders(parsed) as McpYamlConfig;

    const name = config?.app?.name ?? "mcp-service";
    const version = config?.app?.version ?? "0.1.0";

    const app = new McpApplication(name, options, version);

    // Base directory for resolving module paths (same dir as config file)
    const basePath = dirname(resolvePath(path));

    // ─── Register container components ────────────────────────────────────────
    if (config?.container) {
      for (const entry of config.container) {
        const ComponentClass = await loadModuleExport(entry.class, basePath);
        app.register(ComponentClass);
      }
    }

    // ─── Register middleware ───────────────────────────────────────────────────
    if (config?.middleware) {
      for (const entry of config.middleware) {
        const MiddlewareClass = await loadModuleExport(entry.class, basePath);
        let instance: Middleware;
        try {
          instance = new (MiddlewareClass as new () => Middleware)();
        } catch (err) {
          throw new MCPKitError(
            ErrorCodes.MIDDLEWARE_INIT_FAILED,
            `Failed to instantiate middleware "${entry.class}": ${err instanceof Error ? err.message : String(err)}`,
            { cause: err instanceof Error ? err : undefined }
          );
        }
        app.use(instance);
      }
    }

    // ─── Register tools ───────────────────────────────────────────────────────
    if (config?.tools) {
      for (const entry of config.tools) {
        if (entry.class) {
          const ToolsClass = await loadModuleExport(entry.class, basePath);
          app.registerTools(ToolsClass);
        } else if (entry.function) {
          const toolFn = await loadModuleExport(entry.function, basePath);
          app.registerTool(toolFn);
        }
      }
    }

    // ─── Configure config-driven middlewares (auth, rateLimit, audit, observability, sandbox) ──
    const configMiddlewares = await createMiddlewaresFromConfig(
      {
        auth: config?.auth,
        rateLimit: config?.rateLimit,
        audit: config?.audit,
        observability: config?.observability,
        sandbox: config?.sandbox,
      },
      basePath
    );
    for (const middleware of configMiddlewares) {
      app.use(middleware);
    }

    // ─── Configure transports ─────────────────────────────────────────────────
    const resolvedTransports = resolveTransportConfigs(config?.server?.transports);
    for (const tc of resolvedTransports) {
      const adapter = _createTransportAdapter(tc, config);
      app.useTransport(adapter);
    }

    return app;
  }

  // ─── Registration ────────────────────────────────────────────────────────────

  /**
   * Register a tool function decorated with @Tool.
   */
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  registerTool(fn: Function): this {
    const descriptor = buildToolDescriptor(fn);

    if (this.tools.has(descriptor.name)) {
      throw new MCPKitError(
        ErrorCodes.TOOL_NAME_CONFLICT,
        `Tool "${descriptor.name}" is already registered`
      );
    }

    this.tools.set(descriptor.name, descriptor);
    this.toolFunctions.set(descriptor.name, fn);

    // Build combined zod schema for validation
    this._buildZodSchema(fn, descriptor);

    return this;
  }

  /**
   * Register all @McpTool() methods from a class decorated with @McpTools().
   * Scans the class prototype and registers each method as a tool.
   *
   * @example
   * ```ts
   * @McpTools()
   * class OrderTools {
   *   @McpTool({ description: "Get an order" })
   *   async getOrder(@McpParam(z.string()) id: string) { ... }
   * }
   *
   * app.registerTools(OrderTools);
   * ```
   */
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  registerTools(ClassConstructor: Function): this {
    if (!isToolsClass(ClassConstructor)) {
      throw new MCPKitError(
        ErrorCodes.TOOLS_CLASS_NOT_MARKED,
        `Class "${ClassConstructor.name}" is not decorated with @McpTools(). ` +
          `Add @McpTools() decorator to the class before calling registerTools().`
      );
    }

    const proto = ClassConstructor.prototype as Record<string, unknown>;
    const methodNames = Object.getOwnPropertyNames(proto).filter(
      (name) => name !== "constructor" && typeof proto[name] === "function"
    );

    for (const methodName of methodNames) {
      const method = proto[methodName] as Function; // eslint-disable-line @typescript-eslint/no-unsafe-function-type
      // Only register methods decorated with @McpTool (which uses same TOOL_META_KEY as @Tool)
      try {
        this.registerTool(method);
      } catch (err) {
        // Skip methods not decorated with @Tool/@McpTool (TOOL_DESCRIPTION_MISSING means no @Tool)
        if (
          err instanceof MCPKitError &&
          err.code === ErrorCodes.TOOL_DESCRIPTION_MISSING
        ) {
          continue;
        }
        throw err;
      }
    }

    return this;
  }

  /**
   * Register a component class in the IoC container.
   */
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  register(ComponentClass: Function): this {
    this.container.register(
      ComponentClass,
      () => new (ComponentClass as new () => unknown)()
    );
    return this;
  }

  /**
   * Register a value/instance directly in the IoC container.
   */
  registerValue<T>(token: Token, value: T): this {
    this.container.register(token, () => value);
    return this;
  }

  /**
   * Add a custom middleware to the pipeline.
   * If the middleware implements lifecycle hooks (onInit/onReady/onShutdown),
   * they will be called automatically during the application lifecycle.
   */
  use(middleware: Middleware): this {
    this.middlewareRegistry.add(middleware);
    return this;
  }

  /**
   * Register an integration module (Browser, MQ, Cache, Vector, LLM, FileSystem).
   * The module's onInit() will be called during run(), and onShutdown() during shutdown().
   *
   * @example
   * ```ts
   * app.registerIntegration(new CacheIntegration({ url: "redis://localhost:6379" }));
   * ```
   */
  registerIntegration(module: IntegrationModule): this {
    this.integrationModules.push(module);
    return this;
  }

  /**
   * Add a transport adapter.
   * If no transports are added before run(), Stdio is used by default.
   *
   * @example
   * ```ts
   * app.useTransport(new StdioTransportAdapter());
   * app.useTransport(new StreamableHttpTransportAdapter({ port: 3000 }));
   * ```
   */
  useTransport(adapter: TransportAdapter): this {
    this.transportAdapters.push(adapter);
    return this;
  }

  /**
   * Get the ToolDescriptor for a registered tool by name.
   */
  getToolDescriptor(name: string): ToolDescriptor {
    const descriptor = this.tools.get(name);
    if (!descriptor) {
      throw new MCPKitError(
        ErrorCodes.TOOL_NOT_FOUND,
        `Tool "${name}" is not registered`
      );
    }
    return descriptor;
  }

  /**
   * Get all registered tool descriptors.
   */
  getAllToolDescriptors(): ToolDescriptor[] {
    return Array.from(this.tools.values());
  }

  // ─── Lifecycle hooks ─────────────────────────────────────────────────────────

  onReady(handler: () => void | Promise<void>): this {
    this.readyHandlers.push(handler);
    return this;
  }

  onShutdown(handler: () => void | Promise<void>): this {
    this.shutdownHandlers.push(handler);
    return this;
  }

  // ─── Run ─────────────────────────────────────────────────────────────────────

  /**
   * Get the DevTools manager instance.
   * Useful for subscribing to DevTools events or reading metrics.
   */
  getDevTools(): DevToolsManager {
    return this.devTools;
  }

  /**
   * Start the MCP server with configured transports.
   * If no transports are configured, defaults to Stdio.
   */
  async run(): Promise<void> {
    // Initialize DevTools with current tool list
    this.devTools.init(
      this.appName,
      this.appVersion,
      Array.from(this.tools.keys())
    );

    const server = this._buildServer();

    // Create transport adapters if none configured
    if (this.transportAdapters.length === 0) {
      this.transportAdapters.push(new StdioTransportAdapter());
    }

    // Register graceful shutdown
    this._registerSignalHandlers(server);

    // Connect all transport adapters to the MCP Server
    for (const adapter of this.transportAdapters) {
      await adapter.connect(server);
    }

    // Initialize integration modules (M4) in registration order
    for (const module of this.integrationModules) {
      await module.onInit();
    }

    // Run middleware init hooks
    await this.middlewareRegistry.runInit();

    // Fire onReady hooks
    for (const handler of this.readyHandlers) {
      await handler();
    }

    // Run middleware ready hooks
    await this.middlewareRegistry.runReady();

    // Notify DevTools that server is ready
    this.devTools.notifyReady();
  }

  // ─── Internal ────────────────────────────────────────────────────────────────

  /**
   * Build the MCP Server instance (exposed for testing).
   */
  _buildServer(): Server {
    const server = new Server(
      { name: this.appName, version: this.appVersion },
      { capabilities: { tools: {} } }
    );

    // list_tools handler
    server.setRequestHandler(ListToolsRequestSchema, () => {
      return {
        tools: Array.from(this.tools.values()).map((d) => ({
          name: d.name,
          description: d.description,
          inputSchema: d.input_schema,
        })),
      };
    });

    // call_tool handler
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (this.isShuttingDown) {
        return {
          content: [{ type: "text", text: "Server is shutting down" }],
          isError: true,
        };
      }

      this.inFlightCount++;
      try {
        const result = await this._callTool(
          request.params.name,
          (request.params.arguments ?? {}) as Record<string, unknown>,
          request.params._meta as Record<string, unknown> | undefined
        );
        return {
          content: [
            {
              type: "text",
              text: typeof result === "string" ? result : JSON.stringify(result),
            },
          ],
        };
      } catch (err) {
        if (err instanceof MCPKitError) {
          const rpcErr = toJSONRPCError(err);
          return {
            content: [{ type: "text", text: JSON.stringify(rpcErr) }],
            isError: true,
          };
        }
        return {
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : String(err),
            },
          ],
          isError: true,
        };
      } finally {
        this.inFlightCount--;
      }
    });

    return server;
  }

  /**
   * Execute a tool by name with given args (used by both server handler and McpTestContext).
   */
  async _callTool(
    name: string,
    args: Record<string, unknown>,
    meta?: Record<string, unknown> | undefined
  ): Promise<unknown> {
    const descriptor = this.tools.get(name);
    if (!descriptor) {
      throw new MCPKitError(
        ErrorCodes.TOOL_NOT_FOUND,
        `Tool "${name}" is not registered`
      );
    }

    const fn = this.toolFunctions.get(name)!;
    const ctx: ToolContext = createToolContext(descriptor, args);

    // Inject request context into ToolContext
    this._injectRequestContext(ctx, meta);

    // Build pipeline
    const allMiddlewares = this._buildMiddlewares();
    const pipeline = new MiddlewarePipeline(allMiddlewares);

    // DevTools: track call timing
    const callStart = Date.now();
    try {
      const result = await pipeline.execute(ctx, async (toolCtx) => {
        return this._invokeToolFunction(fn, toolCtx);
      });
      this.devTools.recordToolCall({
        toolName: name,
        durationMs: Date.now() - callStart,
        success: true,
        timestamp: callStart,
      });
      return result;
    } catch (err) {
      this.devTools.recordToolCall({
        toolName: name,
        durationMs: Date.now() - callStart,
        success: false,
        timestamp: callStart,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /**
   * Invoke the tool function, resolving @Inject parameters from the container.
   */
  private async _invokeToolFunction(
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
    fn: Function,
    ctx: ToolContext
  ): Promise<unknown> {
    const injectMetas = getInjectableParams(fn);
    const injectIndices = new Map(injectMetas.map((m) => [m.index, m.token]));

    // Get param names from the descriptor's input_schema
    const paramNames = Object.keys(ctx.tool.input_schema.properties);

    // Build argument array
    const totalParams = paramNames.length + injectMetas.length;
    const fnArgs: unknown[] = new Array(totalParams).fill(undefined);

    // Fill @Param args from ctx.args
    let paramIdx = 0;
    for (let i = 0; i < totalParams; i++) {
      if (injectIndices.has(i)) {
        const token = injectIndices.get(i)!;
        fnArgs[i] = this.container.resolve(token);
      } else {
        fnArgs[i] = ctx.args[paramNames[paramIdx]];
        paramIdx++;
      }
    }

    return fn(...fnArgs);
  }

  /**
   * Inject request context into ToolContext.attributes.__request__.
   *
   * For HTTP transports, the context is stored in AsyncLocalStorage by the
   * transport adapter. For Stdio, we build it from _meta and environment variables.
   */
  private _injectRequestContext(
    ctx: ToolContext,
    meta?: Record<string, unknown> | undefined
  ): void {
    // Check AsyncLocalStorage first (set by HTTP transport adapters)
    const httpContext = getCurrentRequestContext();
    if (httpContext) {
      ctx.attributes.set("__request__", httpContext);
      return;
    }

    // For Stdio mode (or when no transport-set context), build from _meta
    const requestContext = buildStdioRequestContext(meta);
    ctx.attributes.set("__request__", requestContext);
  }

  private _buildMiddlewares(): Middleware[] {
    const all: Middleware[] = [...this.middlewareRegistry.getAll()];

    if (!this.options.disableValidation) {
      all.push(new ValidationMiddleware(this.toolSchemas));
    }

    // Assign default order=50 to middlewares without an explicit order
    for (const m of all) {
      if (m.order === undefined || m.order === null) {
        Object.defineProperty(m, "order", { value: 50, writable: false, configurable: true });
      }
    }

    // Sort ascending by order: lower = outermost layer
    // Order convention: Observability=5, Auth=10, Audit=15, RateLimit=20, Sandbox=25,
    //                   User custom=50 (default), Validation=100
    all.sort((a, b) => a.order - b.order);

    return all;
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  private _buildZodSchema(fn: Function, descriptor: ToolDescriptor): void {
    const paramMetas = paramSchemaRegistry.get(fn) ?? [];
    const injectMetas = getInjectableParams(fn);
    const injectIndices = new Set(injectMetas.map((m) => m.index));

    const shape: z.ZodRawShape = {};
    const paramNames = Object.keys(descriptor.input_schema.properties);

    let nameIdx = 0;
    for (const meta of [...paramMetas].sort((a, b) => a.index - b.index)) {
      if (injectIndices.has(meta.index)) continue;
      const name = paramNames[nameIdx++];
      if (name) {
        shape[name] = meta.schema;
      }
    }

    if (Object.keys(shape).length > 0) {
      this.toolSchemas.set(descriptor.name, z.object(shape));
    }
  }

  private _registerSignalHandlers(server: Server): void {
    const shutdown = async () => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;

      // Fire onShutdown hooks
      for (const handler of this.shutdownHandlers) {
        await handler();
      }

      // Close transport adapters in reverse order
      for (const adapter of [...this.transportAdapters].reverse()) {
        try {
          await adapter.close();
        } catch (err) {
          console.error(
            `[mcp-kit] Error closing ${adapter.type} transport:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }

      // Shutdown integration modules (M4) in reverse registration order
      for (const module of [...this.integrationModules].reverse()) {
        await module.onShutdown();
      }

      // Run middleware shutdown hooks
      await this.middlewareRegistry.runShutdown();

      // Wait for in-flight requests
      const deadline = Date.now() + this.options.shutdownTimeoutMs;
      while (this.inFlightCount > 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }

      if (this.inFlightCount > 0) {
        console.error(
          `[mcp-kit] Graceful shutdown timed out with ${this.inFlightCount} in-flight requests`
        );
        process.exit(1);
      }

      // Notify DevTools before closing
      this.devTools.notifyShutdown();

      await server.close();
      process.exit(0);
    };

    process.on("SIGTERM", () => void shutdown());
    process.on("SIGINT", () => void shutdown());
  }
}

// ─── Transport Adapter Factory ────────────────────────────────────────────────

/**
 * Create a TransportAdapter from resolved config.
 * Internal helper for McpApplication.fromConfig().
 */
function _createTransportAdapter(
  config: ResolvedTransportConfig,
  yamlConfig?: McpYamlConfig
): TransportAdapter {
  switch (config.type) {
    case "stdio":
      return new StdioTransportAdapter();

    case "streamable_http":
      return new StreamableHttpTransportAdapter({
        port: config.port,
        host: config.host,
        path: config.path,
        cors: config.cors,
        maxBodyBytes: config.maxBodyBytes,
        gzip: config.gzip,
        sessionIdGenerator: config.sessionIdGenerator,
        authConfigured: !!yamlConfig?.auth?.strategies?.length,
      });

    case "sse":
      return new SseTransportAdapter({
        port: config.port,
        host: config.host,
        ssePath: config.ssePath,
        messagePath: config.messagePath,
        cors: config.cors,
      });

    default:
      throw new MCPKitError(
        ErrorCodes.MODULE_PATH_INVALID,
        `Unknown transport type: "${(config as { type: string }).type}". Valid types: stdio, streamable_http, sse`
      );
  }
}


