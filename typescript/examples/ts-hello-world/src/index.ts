/**
 * ts-hello-world: Minimal mcp-kit example
 *
 * Demonstrates:
 * - @Tool decorator
 * - @Param with zod schema
 * - McpApplication startup
 */
import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Tool definition ──────────────────────────────────────────────────────────

/**
 * Echo tool: returns the input message prefixed with "echo: "
 */
export async function echo(msg: string): Promise<string> {
  return `echo: ${msg}`;
}
// Apply decorators manually (compatible with all bundlers)
Param(z.string().min(1), { description: "Message to echo" })(echo, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echo);

// ─── Application setup ────────────────────────────────────────────────────────

const app = new McpApplication("hello-world");

app.registerTool(echo);

app.onReady(() => {
  // stderr so it doesn't interfere with MCP stdio protocol
  process.stderr.write("[hello-world] MCP server ready\n");
});

// Start the server (Stdio transport)
await app.run();
