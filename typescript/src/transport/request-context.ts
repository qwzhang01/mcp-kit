/**
 * Request context builder for cross-transport context injection.
 *
 * Provides a unified mechanism to build RequestContext from different
 * transport layers, so middleware (Auth, RateLimit, Audit) can work
 * identically regardless of transport type.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestContext } from "./types.js";

// ─── AsyncLocalStorage for request context ────────────────────────────────────

/**
 * Global AsyncLocalStorage instance for storing per-request RequestContext.
 *
 * HTTP transport adapters set this before the MCP Server processes the request,
 * and _callTool() reads it to inject into ToolContext.
 *
 * For Stdio mode, _callTool() falls back to building context from _meta + env.
 */
export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

/**
 * Run a callback with a specific RequestContext in AsyncLocalStorage.
 * Used by HTTP transport adapters to set context before MCP Server processes the request.
 *
 * @example
 * ```ts
 * await runWithRequestContext(requestContext, async () => {
 *   await mcpTransport.handleRequest(req, res, body);
 * });
 * ```
 */
export async function runWithRequestContext<T>(
  context: RequestContext,
  fn: () => Promise<T>
): Promise<T> {
  return requestContextStorage.run(context, fn);
}

/**
 * Get the current RequestContext from AsyncLocalStorage.
 * Returns undefined if not in a request context (e.g., Stdio mode).
 */
export function getCurrentRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}

// ─── Context builders ─────────────────────────────────────────────────────────

/**
 * Build a RequestContext for Stdio transport.
 *
 * In Stdio mode, there are no HTTP headers. We extract credentials from:
 * 1. MCP Request `_meta.apiKey` → x-api-key header
 * 2. MCP Request `_meta.token` → authorization header
 * 3. Environment variable `MCP_API_KEY` → x-api-key header (fallback)
 *
 * @param meta - The `_meta` field from the MCP Request
 */
export function buildStdioRequestContext(
  meta?: Record<string, unknown> | undefined
): RequestContext {
  const headers: Record<string, string> = {};

  // Extract from _meta.apiKey
  const metaApiKey = meta?.apiKey as string | undefined;
  if (metaApiKey) {
    headers["x-api-key"] = metaApiKey;
  }

  // Extract from _meta.token (e.g., "Bearer eyJ...")
  const metaToken = meta?.token as string | undefined;
  if (metaToken) {
    headers["authorization"] = metaToken;
  }

  // Fallback: MCP_API_KEY environment variable
  if (!headers["x-api-key"] && !headers["authorization"]) {
    const envApiKey = process.env.MCP_API_KEY;
    if (envApiKey) {
      headers["x-api-key"] = envApiKey;
    }
  }

  return {
    headers,
    transportType: "stdio",
  };
}

/**
 * Build a RequestContext from HTTP transport request context.
 *
 * For Streamable HTTP and SSE transports, the request context
 * has already been built by the adapter. This function ensures
 * the context is properly typed.
 */
export function buildHttpRequestContext(context: {
  headers: Record<string, string>;
  clientIp?: string;
  method?: string;
  transportType: "streamable_http" | "sse";
}): RequestContext {
  return {
    headers: context.headers,
    clientIp: context.clientIp,
    method: context.method,
    transportType: context.transportType,
  };
}
