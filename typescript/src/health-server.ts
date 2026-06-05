/**
 * Health check and introspection endpoints for mcp-kit.
 *
 * Provides:
 * - /healthz  - Basic liveness probe (is the process alive?)
 * - /readyz   - Readiness probe (is the server ready to serve traffic?)
 * - /livez    - Detailed liveness with dependency checks
 * - /metrics  - Prometheus metrics endpoint
 * - /inspect  - Tool introspection (list tools, schemas, config summary)
 *
 * Usage:
 * ```ts
 * import { createHealthServer } from "@mcp-kit/core";
 *
 * const healthServer = createHealthServer(app, {
 *   port: 9090,
 *   metrics: globalMetrics,
 *   healthChecks: globalHealthChecks,
 * });
 * await healthServer.start();
 * ```
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { McpApplication } from "./application.js";
import type { MetricsCollector } from "./observability.js";
import type { HealthCheckRegistry, HealthCheckResult } from "./observability.js";

// ─── Health Server Options ────────────────────────────────────────────────────

export interface HealthServerOptions {
  /** Port to listen on (default: 9090) */
  port?: number;
  /** Host to bind to (default: 0.0.0.0) */
  host?: string;
  /** Metrics collector for /metrics endpoint */
  metrics?: MetricsCollector;
  /** Health check registry for /readyz and /livez endpoints */
  healthChecks?: HealthCheckRegistry;
  /** Enable /inspect endpoint (default: true in dev, false in prod) */
  enableInspect?: boolean;
  /** Secret token required for /inspect endpoint (optional) */
  inspectToken?: string;
}

// ─── HealthServer ─────────────────────────────────────────────────────────────

/**
 * Lightweight HTTP server for health checks, metrics, and introspection.
 * Runs on a separate port from the MCP server.
 */
export class HealthServer {
  private server: ReturnType<typeof createServer> | null = null;
  private isReady = false;

  constructor(
    private readonly app: McpApplication,
    private readonly options: HealthServerOptions = {}
  ) {}

  /**
   * Mark the server as ready to serve traffic.
   * Call this after all initialization is complete.
   */
  setReady(ready: boolean): void {
    this.isReady = ready;
  }

  /**
   * Start the health server.
   */
  async start(): Promise<void> {
    const port = this.options.port ?? 9090;
    const host = this.options.host ?? "0.0.0.0";

    this.server = createServer((req, res) => {
      void this._handleRequest(req, res);
    });

    return new Promise((resolve, reject) => {
      this.server!.listen(port, host, () => {
        console.log(`[mcp-kit] Health server listening on http://${host}:${port}`);
        resolve();
      });
      this.server!.on("error", reject);
    });
  }

  /**
   * Stop the health server.
   */
  async stop(): Promise<void> {
    if (!this.server) return;
    return new Promise((resolve, reject) => {
      this.server!.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  /**
   * Register health/metrics routes on an existing HTTP server.
   * Use this when the MCP HTTP transport already has an HTTP server,
   * so you don't need a separate health check port.
   *
   * @example
   * ```ts
   * const adapter = new StreamableHttpTransportAdapter({ port: 3000 });
   * await adapter.connect(server);
   *
   * const healthServer = new HealthServer(app, { metrics: globalMetrics });
   * healthServer.registerRoutes(adapter.getHttpServer()!);
   * ```
   */
  registerRoutes(httpServer: ReturnType<typeof createServer>): void {
    // Remove any existing request listener and wrap it
    const existingHandler = httpServer.listeners("request")[0] as
      | ((req: IncomingMessage, res: ServerResponse) => void)
      | undefined;

    httpServer.removeAllListeners("request");

    httpServer.on("request", (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? "/";

      // Check if this is a health/metrics/inspect route
      const healthPaths = ["/healthz", "/readyz", "/livez", "/metrics", "/inspect"];
      if (healthPaths.some((p) => url.split("?")[0] === p)) {
        void this._handleRequest(req, res);
      } else if (existingHandler) {
        existingHandler(req, res);
      } else {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not Found" }));
      }
    });
  }

  private async _handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? "/";
    const method = req.method ?? "GET";

    if (method !== "GET") {
      this._respond(res, 405, { error: "Method Not Allowed" });
      return;
    }

    try {
      switch (url.split("?")[0]) {
        case "/healthz":
          this._handleHealthz(res);
          break;
        case "/readyz":
          await this._handleReadyz(res);
          break;
        case "/livez":
          await this._handleLivez(res);
          break;
        case "/metrics":
          this._handleMetrics(res);
          break;
        case "/inspect":
          this._handleInspect(req, res);
          break;
        default:
          this._respond(res, 404, { error: "Not Found" });
      }
    } catch (err) {
      this._respond(res, 500, {
        error: "Internal Server Error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** GET /healthz - Basic liveness: is the process alive? */
  private _handleHealthz(res: ServerResponse): void {
    this._respond(res, 200, { status: "ok", timestamp: new Date().toISOString() });
  }

  /** GET /readyz - Readiness: is the server ready to serve traffic? */
  private async _handleReadyz(res: ServerResponse): Promise<void> {
    if (!this.isReady) {
      this._respond(res, 503, {
        status: "not_ready",
        message: "Server is not ready yet",
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (this.options.healthChecks) {
      const result = await this.options.healthChecks.check();
      const statusCode = result.status === "healthy" ? 200 : result.status === "degraded" ? 200 : 503;
      this._respond(res, statusCode, result);
    } else {
      this._respond(res, 200, { status: "ready", timestamp: new Date().toISOString() });
    }
  }

  /** GET /livez - Detailed liveness with dependency checks */
  private async _handleLivez(res: ServerResponse): Promise<void> {
    const result: HealthCheckResult = this.options.healthChecks
      ? await this.options.healthChecks.check()
      : { status: "healthy", checks: {}, timestamp: new Date().toISOString() };

    const statusCode = result.status === "unhealthy" ? 503 : 200;
    this._respond(res, statusCode, result);
  }

  /** GET /metrics - Prometheus metrics */
  private _handleMetrics(res: ServerResponse): void {
    if (!this.options.metrics) {
      this._respond(res, 404, { error: "Metrics not configured" });
      return;
    }

    const text = this.options.metrics.getPrometheusText();
    res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
    res.end(text);
  }

  /** GET /inspect - Tool introspection */
  private _handleInspect(req: IncomingMessage, res: ServerResponse): void {
    const enableInspect = this.options.enableInspect ?? process.env["NODE_ENV"] !== "production";

    if (!enableInspect) {
      this._respond(res, 403, { error: "Inspect endpoint is disabled in production" });
      return;
    }

    // Check inspect token if configured
    if (this.options.inspectToken) {
      const authHeader = req.headers["authorization"] ?? "";
      const token = authHeader.replace("Bearer ", "");
      if (token !== this.options.inspectToken) {
        this._respond(res, 401, { error: "Unauthorized" });
        return;
      }
    }

    const tools = this.app.getAllToolDescriptors().map((d) => ({
      name: d.name,
      description: d.description,
      inputSchema: d.input_schema,
      tags: d.tags,
    }));

    this._respond(res, 200, {
      service: {
        name: (this.app as unknown as { appName: string }).appName ?? "mcp-service",
        toolCount: tools.length,
        timestamp: new Date().toISOString(),
      },
      tools,
    });
  }

  private _respond(res: ServerResponse, status: number, body: unknown): void {
    const json = JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(json),
    });
    res.end(json);
  }
}

/**
 * Create and configure a health server for a McpApplication.
 *
 * @example
 * ```ts
 * const app = new McpApplication("my-service");
 * const health = createHealthServer(app, {
 *   port: 9090,
 *   metrics: globalMetrics,
 *   healthChecks: globalHealthChecks,
 * });
 *
 * app.onReady(async () => {
 *   await health.start();
 *   health.setReady(true);
 * });
 *
 * app.onShutdown(async () => {
 *   health.setReady(false);
 *   await health.stop();
 * });
 * ```
 */
export function createHealthServer(
  app: McpApplication,
  options: HealthServerOptions = {}
): HealthServer {
  return new HealthServer(app, options);
}
