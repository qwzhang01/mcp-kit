/**
 * Stdio transport adapter for mcp-kit.
 *
 * Wraps the MCP SDK's StdioServerTransport, providing the standard
 * TransportAdapter interface for McpApplication.
 *
 * This is the default transport for local process communication
 * (stdin/stdout), used when running as a local MCP server.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { TransportAdapter } from "./types.js";

/**
 * Stdio transport adapter.
 *
 * Communicates via stdin/stdout, suitable for local process communication
 * where an Agent (e.g., Claude Desktop) spawns the MCP server as a child process.
 *
 * @example
 * ```ts
 * const adapter = new StdioTransportAdapter();
 * await adapter.connect(server);
 * ```
 */
export class StdioTransportAdapter implements TransportAdapter {
  readonly type = "stdio" as const;

  private transport: StdioServerTransport | null = null;

  async connect(server: Server): Promise<void> {
    this.transport = new StdioServerTransport();
    await server.connect(this.transport);
  }

  async close(): Promise<void> {
    // StdioServerTransport does not expose a close method.
    // The process will exit naturally during shutdown.
    this.transport = null;
  }
}
