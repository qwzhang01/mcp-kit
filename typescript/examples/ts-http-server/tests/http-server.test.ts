import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { McpApplication, McpTestContext, ErrorCodes } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Fixture: greet tool (same as src/index.ts but isolated for testing) ──────

export async function greetForTest(name: string): Promise<string> {
  return `Hello, ${name}! Welcome to mcp-kit HTTP server.`;
}
Param(z.string().min(1), { description: "Name to greet" })(greetForTest, undefined, 0);
Tool({ description: "Greet someone by name" })(greetForTest);

export async function getServerTimeForTest(): Promise<string> {
  return new Date().toISOString();
}
Tool({ description: "Get the current server time in ISO format" })(getServerTimeForTest);

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("ts-http-server", () => {
  it("greet tool returns greeting message", async () => {
    const app = new McpApplication("http-server-test");
    app.registerTool(greetForTest);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("greet_for_test", { name: "World" });
    expect(result).toBe("Hello, World! Welcome to mcp-kit HTTP server.");
  });

  it("greet tool rejects empty name", async () => {
    const app = new McpApplication("http-server-test");
    app.registerTool(greetForTest);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("greet_for_test", { name: "" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("greet tool rejects missing name", async () => {
    const app = new McpApplication("http-server-test");
    app.registerTool(greetForTest);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("greet_for_test", {})
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("get_server_time returns valid ISO date", async () => {
    const app = new McpApplication("http-server-test");
    app.registerTool(getServerTimeForTest);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("get_server_time_for_test", {});
    expect(typeof result).toBe("string");
    expect(Date.parse(result as string)).not.toBeNaN();
  });

  it("greet tool descriptor has correct structure", () => {
    const app = new McpApplication("http-server-test");
    app.registerTool(greetForTest);

    const descriptor = app.getToolDescriptor("greet_for_test");
    expect(descriptor.name).toBe("greet_for_test");
    expect(descriptor.description).toBe("Greet someone by name");
    expect(descriptor.input_schema.properties).toHaveProperty("name");
    expect(descriptor.input_schema.required).toContain("name");
  });
});
