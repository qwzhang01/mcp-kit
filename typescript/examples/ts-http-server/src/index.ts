/**
 * ts-http-server: Streamable HTTP transport example
 *
 * Demonstrates:
 * - StreamableHttpTransportAdapter for remote MCP access
 * - CORS configuration for browser clients
 * - Health check endpoints (/healthz, /readyz)
 * - Request context injection for authentication
 */
import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { StreamableHttpTransportAdapter } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Tool definition ──────────────────────────────────────────────────────────

/**
 * Greet tool: returns a greeting message
 */
export async function greet(name: string): Promise<string> {
  return `Hello, ${name}! Welcome to mcp-kit HTTP server.`;
}
Param(z.string().min(1), { description: "Name to greet" })(greet, undefined, 0);
Tool({ description: "Greet someone by name" })(greet);

/**
 * Time tool: returns the current server time
 */
export async function getServerTime(): Promise<string> {
  return new Date().toISOString();
}
Tool({ description: "Get the current server time in ISO format" })(getServerTime);

// ─── Application setup ────────────────────────────────────────────────────────

const app = new McpApplication("http-server");

app.registerTool(greet);
app.registerTool(getServerTime);

// Configure Streamable HTTP transport
const httpTransport = new StreamableHttpTransportAdapter({
  port: Number(process.env.MCP_SERVER_PORT) || 3000,
  host: "0.0.0.0",
  path: "/mcp",
  cors: {
    origins: ["*"],
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-API-Key"],
    exposedHeaders: ["Mcp-Session-Id"],
    credentials: true,
  },
  sessionIdGenerator: "stateless",
});

app.useTransport(httpTransport);

app.onReady(() => {
  process.stderr.write("[http-server] MCP server ready on http://0.0.0.0:3000/mcp\n");
  process.stderr.write("[http-server] Health check: http://0.0.0.0:3000/healthz\n");
});

// Start the server
await app.run();
