/**
 * SSE transport adapter for mcp-kit (deprecated).
 *
 * Wraps the MCP SDK's SSEServerTransport, providing the standard
 * TransportAdapter interface. This transport is deprecated in favor
 * of StreamableHTTPServerTransport (see streamable-http-adapter.ts).
 *
 * @deprecated Use StreamableHttpTransportAdapter instead.
 * SSE transport is superseded by the Streamable HTTP transport
 * in MCP specification 2025-03-26+.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { TransportAdapter, RequestContext, SseTransportConfig } from "./types.js";
import { buildCorsHeaders, type CorsOptions } from "../http-integration.js";
import { runWithRequestContext } from "./request-context.js";

/**
 * SSE transport adapter (deprecated).
 *
 * Implements the legacy SSE-based MCP transport using:
 * - GET /sse: Establish SSE stream for server→client messages
 * - POST /messages: Client→server messages
 *
 * @deprecated Use StreamableHttpTransportAdapter instead.
 */
export class SseTransportAdapter implements TransportAdapter {
  readonly type = "sse" as const;

  private readonly config: {
    port: number;
    host: string;
    ssePath: string;
    messagePath: string;
    cors?: SseTransportConfig["cors"];
  };

  private httpServer: ReturnType<typeof createServer> | null = null;
  private sseTransport: SSEServerTransport | null = null;

  constructor(config: SseTransportConfig = {}) {
    this.config = {
      port: config.port ?? 3000,
      host: config.host ?? "0.0.0.0",
      ssePath: config.ssePath ?? "/sse",
      messagePath: config.messagePath ?? "/messages",
      cors: config.cors,
    };

    console.warn(
      `[mcp-kit] WARNING: SSE transport is deprecated. Use StreamableHttpTransportAdapter instead.`
    );
  }

  async connect(server: Server): Promise<void> {
    // SSE transport is created per-connection on GET /sse,
    // but we only support a single connection for simplicity.
    // The MCP server needs to be connected once.

    this.httpServer = createServer(async (req, res) => {
      await this._handleRequest(req, res, server);
    });

    return new Promise((resolve, reject) => {
      this.httpServer!.listen(this.config.port, this.config.host, () => {
        console.log(
          `[mcp-kit] SSE transport (deprecated) listening on http://${this.config.host}:${this.config.port}`
        );
        resolve();
      });
      this.httpServer!.on("error", reject);
    });
  }

  async close(): Promise<void> {
    if (this.sseTransport) {
      await this.sseTransport.close();
      this.sseTransport = null;
    }

    if (this.httpServer) {
      await new Promise<void>((resolve, reject) => {
        this.httpServer!.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      this.httpServer = null;
    }
  }

  /**
   * Get the underlying HTTP server for route mounting.
   */
  getHttpServer(): ReturnType<typeof createServer> | null {
    return this.httpServer;
  }

  private async _handleRequest(req: IncomingMessage, res: ServerResponse, server: Server): Promise<void> {
    const url = req.url ?? "/";
    const method = req.method ?? "GET";
    const corsHeaders = buildCorsHeaders(
      req.headers["origin"],
      this.config.cors as CorsOptions | undefined
    );

    // CORS preflight
    if (method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    // Route: SSE connection (GET)
    if (url.split("?")[0] === this.config.ssePath && method === "GET") {
      // Close previous transport if exists
      if (this.sseTransport) {
        await this.sseTransport.close();
      }

      this.sseTransport = new SSEServerTransport(this.config.messagePath, res);
      await server.connect(this.sseTransport);
      return;
    }

    // Route: Message posting (POST)
    if (url.split("?")[0] === this.config.messagePath && method === "POST") {
      if (!this.sseTransport) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders });
        res.end(JSON.stringify({ error: "No active SSE connection" }));
        return;
      }

      // Build and inject request context via AsyncLocalStorage
      const requestContext = this._buildRequestContext(req);
      const body = await this._readBody(req);

      await runWithRequestContext(requestContext, async () => {
        await this.sseTransport!.handlePostMessage(
          req as Parameters<SSEServerTransport["handlePostMessage"]>[0],
          res,
          body
        );
      });
      return;
    }

    // Route: Not found
    res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders });
    res.end(JSON.stringify({ error: "Not Found" }));
  }

  private async _readBody(req: IncomingMessage): Promise<unknown> {
    const maxBytes = 1024 * 1024; // 1MB default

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

  /**
   * Build RequestContext from an SSE/HTTP request.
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
      transportType: "sse",
    };
  }
}
