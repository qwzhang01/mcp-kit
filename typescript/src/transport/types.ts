/**
 * Transport layer types for mcp-kit.
 *
 * Provides a unified adapter interface for MCP transport protocols:
 * - Stdio (local process communication)
 * - Streamable HTTP (recommended HTTP transport, MCP spec 2025-03-26+)
 * - SSE (legacy HTTP transport, deprecated)
 */

import type { Server } from "@modelcontextprotocol/sdk/server/index.js";

// ─── RequestContext ────────────────────────────────────────────────────────────

/**
 * Unified request context injected into ToolContext.attributes.__request__.
 * Available in all transport modes, enabling middleware (Auth, RateLimit, etc.)
 * to work without transport-specific logic.
 */
export interface RequestContext {
  /** HTTP request headers (lowercase keys). Stdio mode: populated from _meta or env vars. */
  headers: Record<string, string>;
  /** Client IP address. Stdio mode: undefined. */
  clientIp?: string;
  /** HTTP method. Stdio mode: undefined. */
  method?: string;
  /** Transport type that received this request */
  transportType: "stdio" | "streamable_http" | "sse";
}

// ─── TransportAdapter ─────────────────────────────────────────────────────────

/**
 * Transport adapter interface.
 *
 * Wraps an MCP SDK transport and provides lifecycle management.
 * Each adapter creates the appropriate MCP transport, connects it
 * to the MCP Server, and manages startup/shutdown.
 */
export interface TransportAdapter {
  /** Unique type identifier for this transport */
  readonly type: "stdio" | "streamable_http" | "sse";

  /**
   * Connect this transport to the given MCP Server.
   * Called during McpApplication.run().
   *
   * @param server - The MCP Server instance to connect to
   */
  connect(server: Server): Promise<void>;

  /**
   * Close this transport and release resources.
   * Called during McpApplication shutdown.
   */
  close(): Promise<void>;
}

// ─── Transport Configuration Types ────────────────────────────────────────────

/**
 * Base configuration for all transport types.
 */
export interface BaseTransportConfig {
  /** Transport type discriminator */
  type?: string;
}

/**
 * Stdio transport configuration.
 * No additional options needed — uses stdin/stdout.
 */
export interface StdioTransportConfig extends BaseTransportConfig {
  type?: "stdio";
}

/**
 * Streamable HTTP transport configuration.
 * Aligns with mcp.yaml server.transports[] schema.
 */
export interface StreamableHttpTransportConfig extends BaseTransportConfig {
  type?: "streamable_http";
  /** Port to listen on (default: 3000) */
  port?: number;
  /** Host to bind to (default: "0.0.0.0") */
  host?: string;
  /** MCP endpoint path (default: "/mcp") */
  path?: string;
  /** CORS configuration */
  cors?: {
    origins?: string[];
    methods?: string[];
    allowedHeaders?: string[];
    exposedHeaders?: string[];
    credentials?: boolean;
    maxAge?: number;
  };
  /** Max request body size in bytes (default: 1MB) */
  maxBodyBytes?: number;
  /** Enable gzip compression (default: true) */
  gzip?: boolean;
  /** Session mode: stateful (sessionIdGenerator) or stateless (undefined) */
  sessionIdGenerator?: "stateful" | "stateless";
  /** Health check server port. If set, health endpoints are mounted on the HTTP server. 0 = disabled */
  healthPort?: number;
  /** Whether auth is configured (used for WARNING log) */
  authConfigured?: boolean;
}

/**
 * SSE transport configuration (deprecated — use streamable_http).
 */
export interface SseTransportConfig extends BaseTransportConfig {
  type?: "sse";
  /** Port to listen on (default: 3000) */
  port?: number;
  /** Host to bind to (default: "0.0.0.0") */
  host?: string;
  /** SSE message endpoint path (default: "/messages") */
  messagePath?: string;
  /** SSE connection path (default: "/sse") */
  ssePath?: string;
  /** CORS configuration */
  cors?: {
    origins?: string[];
    methods?: string[];
    allowedHeaders?: string[];
    exposedHeaders?: string[];
    credentials?: boolean;
    maxAge?: number;
  };
}

/**
 * Union type for all transport configurations.
 */
export type TransportConfig =
  | StdioTransportConfig
  | StreamableHttpTransportConfig
  | SseTransportConfig;
