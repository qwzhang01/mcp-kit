/**
 * Transport layer module for mcp-kit.
 *
 * Provides unified adapter interfaces for MCP transport protocols:
 * - Stdio (local process communication)
 * - Streamable HTTP (recommended, MCP spec 2025-03-26+)
 * - SSE (legacy, deprecated)
 *
 * @example
 * ```ts
 * import { StdioTransportAdapter, StreamableHttpTransportAdapter } from "mcp-kit/transport";
 * ```
 */

// Types
export type {
  TransportAdapter,
  RequestContext,
  TransportConfig,
  StdioTransportConfig,
  StreamableHttpTransportConfig,
  SseTransportConfig,
  BaseTransportConfig,
} from "./types.js";

// Adapters
export { StdioTransportAdapter } from "./stdio-adapter.js";
export { StreamableHttpTransportAdapter } from "./streamable-http-adapter.js";
export { SseTransportAdapter } from "./sse-adapter.js";

// Request context builder
export { buildStdioRequestContext, buildHttpRequestContext, requestContextStorage, runWithRequestContext, getCurrentRequestContext } from "./request-context.js";
