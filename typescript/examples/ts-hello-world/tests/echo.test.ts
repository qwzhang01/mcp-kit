import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { McpApplication, McpTestContext, ErrorCodes } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Fixture: echo tool (same as src/index.ts but isolated for testing) ───────

export async function echoForTest(msg: string): Promise<string> {
  return `echo: ${msg}`;
}
Param(z.string().min(1), { description: "Message to echo" })(echoForTest, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echoForTest);

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("echo tool", () => {
  it("returns echoed message", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("echo_for_test", { msg: "hello" });
    expect(result).toBe("echo: hello");
  });

  it("returns echoed message with special characters", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("echo_for_test", { msg: "Hello, World! 🌍" });
    expect(result).toBe("echo: Hello, World! 🌍");
  });

  it("rejects empty message (min(1) validation)", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("echo_for_test", { msg: "" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("rejects missing message", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("echo_for_test", {})
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("tool descriptor has correct structure", () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const descriptor = app.getToolDescriptor("echo_for_test");
    expect(descriptor.name).toBe("echo_for_test");
    expect(descriptor.description).toBe("Echo a message back to the caller");
    expect(descriptor.input_schema.properties).toHaveProperty("msg");
    expect(descriptor.input_schema.required).toContain("msg");
  });
});
