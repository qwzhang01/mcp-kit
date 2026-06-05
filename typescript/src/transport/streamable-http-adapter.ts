/**
 * Streamable HTTP transport adapter for mcp-kit.
 *
 * Wraps the MCP SDK's StreamableHTTPServerTransport, providing:
 * - Node.js HTTP server creation and request routing
 * - CORS middleware integration
 * - HTTP request context injection for auth/rate-limit middleware
 * - Stateless/stateful session configuration
 * - HealthServer route mounting
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { TransportAdapter, RequestContext } from "./types.js";
import type { StreamableHttpTransportConfig } from "./types.js";
import { buildCorsHeaders, type CorsOptions } from "../http-integration.js";
import { runWithRequestContext } from "./request-context.js";

/**
 * Streamable HTTP transport adapter.
 *
 * Implements the MCP Streamable HTTP transport specification (2025-03-26+),
 * supporting both SSE streaming and direct JSON responses.
 *
 * @example
 * ```ts
 * const adapter = new StreamableHttpTransportAdapter({ port: 3000 });
 * await adapter.connect(server);
 * ```
 */
export class StreamableHttpTransportAdapter implements TransportAdapter {
  readonly type = "streamable_http" as const;

  private readonly config: Required<Pick<StreamableHttpTransportConfig, "port" | "host" | "path">> &
    Pick<StreamableHttpTransportConfig, "cors" | "maxBodyBytes" | "gzip" | "sessionIdGenerator" | "healthPort" | "authConfigured">;

  private httpServer: ReturnType<typeof createServer> | null = null;
  private transport: StreamableHTTPServerTransport | null = null;

  constructor(config: StreamableHttpTransportConfig = {}) {
    this.config = {
      port: config.port ?? 3000,
      host: config.host ?? "0.0.0.0",
      path: config.path ?? "/mcp",
      cors: config.cors,
      maxBodyBytes: config.maxBodyBytes,
      gzip: config.gzip,
      sessionIdGenerator: config.sessionIdGenerator,
      healthPort: config.healthPort,
      authConfigured: config.authConfigured,
    };
  }

  async connect(server: Server): Promise<void> {
    // Warn if no auth configured for HTTP transport
    if (!this.config.authConfigured) {
      console.warn(
        `[mcp-kit] WARNING: Streamable HTTP transport is running without authentication. ` +
        `This is not recommended for production. Configure auth in mcp.yaml.`
      );
    }

    // Create StreamableHTTP transport
    const sessionIdGenerator =
      this.config.sessionIdGenerator === "stateful"
        ? () => randomUUID()
        : undefined; // undefined = stateless mode

    this.transport = new StreamableHTTPServerTransport({ sessionIdGenerator });

    // Connect MCP server to transport
    await server.connect(this.transport);

    // Create HTTP server
    this.httpServer = createServer(async (req, res) => {
      await this._handleRequest(req, res);
    });

    // Start listening
    return new Promise((resolve, reject) => {
      this.httpServer!.listen(this.config.port, this.config.host, () => {
        console.log(
          `[mcp-kit] Streamable HTTP transport listening on http://${this.config.host}:${this.config.port}${this.config.path}`
        );
        resolve();
      });
      this.httpServer!.on("error", reject);
    });
  }

  async close(): Promise<void> {
    // Close HTTP server first
    if (this.httpServer) {
      await new Promise<void>((resolve, reject) => {
        this.httpServer!.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      this.httpServer = null;
    }

    // Close MCP transport
    if (this.transport) {
      await this.transport.close();
      this.transport = null;
    }
  }

  /**
   * Get the underlying HTTP server for mounting additional routes (e.g., HealthServer).
   */
  getHttpServer(): ReturnType<typeof createServer> | null {
    return this.httpServer;
  }

  /**
   * Build RequestContext from an HTTP request.
   * This is stored per-request so _callTool() can inject it into ToolContext.
   */
  private _buildRequestContext(req: IncomingMessage): RequestContext {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === "string") {
        headers[key] = value;
      } else if (Array.isArray(value)) {
        headers[key] = value.join(", ");
      }
    }

    return {
      headers,
      clientIp: req.socket.remoteAddress,
      method: req.method,
      transportType: "streamable_http",
    };
  }

  private async _handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? "/";
    const method = req.method ?? "GET";

    // CORS preflight
    if (method === "OPTIONS") {
      const corsHeaders = buildCorsHeaders(
        req.headers["origin"],
        this.config.cors as CorsOptions | undefined
      );
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    // Add CORS headers to all responses
    const corsHeaders = buildCorsHeaders(
      req.headers["origin"],
      this.config.cors as CorsOptions | undefined
    );

    // Route: MCP endpoint
    if (url.split("?")[0] === this.config.path && (method === "POST" || method === "GET" || method === "DELETE")) {
      // Build request context for this request
      const requestContext = this._buildRequestContext(req);

      // Parse body for POST requests
      let parsedBody: unknown;
      if (method === "POST") {
        parsedBody = await this._readBody(req);
      }

      // Wrap the request handling in AsyncLocalStorage so _callTool()
      // can retrieve the request context from any middleware
      await runWithRequestContext(requestContext, async () => {
        try {
          await this.transport!.handleRequest(
            req as Parameters<StreamableHTTPServerTransport["handleRequest"]>[0],
            res,
            parsedBody
          );
        } catch (err) {
          // If handleRequest throws, send a 500 response
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json", ...corsHeaders });
            res.end(JSON.stringify({ error: "Internal Server Error" }));
          }
        }
      });
      return;
    }

    // Route: Not found
    res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders });
    res.end(JSON.stringify({ error: "Not Found" }));
  }

  /**
   * Read and parse the request body.
   * Enforces maxBodyBytes limit.
   */
  private async _readBody(req: IncomingMessage): Promise<unknown> {
    const maxBytes = this.config.maxBodyBytes ?? 1024 * 1024; // 1MB default

    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalSize = 0;

      req.on("data", (chunk: Buffer) => {
        totalSize += chunk.length;
        if (totalSize > maxBytes) {
          reject(new Error(`Request body exceeds maximum size of ${maxBytes} bytes`));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf-8");
        try {
          resolve(body ? JSON.parse(body) : undefined);
        } catch {
          resolve(body);
        }
      });

      req.on("error", reject);
    });
  }
}
