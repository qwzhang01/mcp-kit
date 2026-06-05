import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { McpApplication } from "../src/application.js";
import { McpTestContext } from "../src/testing.js";
import { ErrorCodes } from "../src/errors.js";
import {
  echoTestTool,
  getDataTool,
  whoAmITool,
  simpleTool,
  strictTool,
  getData2Tool,
  FakeRepository,
  MockRepository,
} from "./fixtures/tools.js";

describe("McpTestContext", () => {
  it("callTool returns the tool's return value", async () => {
    const app = new McpApplication("test");
    app.registerTool(echoTestTool);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("echo_test_tool", { msg: "hello" });
    expect(result).toBe("echo: hello");
  });

  it("throws MCPKIT-CORE-004 for nonexistent tool", async () => {
    const app = new McpApplication("test");
    const ctx = McpTestContext.withApp(app);

    await expect(ctx.callTool("nonexistent", {})).rejects.toMatchObject({
      code: ErrorCodes.TOOL_NOT_FOUND,
    });
  });

  it("mock() replaces injected dependency", async () => {
    const app = new McpApplication("test");
    app.register(FakeRepository);
    app.registerTool(getDataTool);

    const mockRepo = new MockRepository();
    const ctx = McpTestContext.withApp(app);
    ctx.mock(FakeRepository, mockRepo);

    const result = await ctx.callTool("get_data_tool", { id: "123" }) as { value: string };
    expect(result.value).toBe("mocked");
  });

  it("asUser() sets ctx.user for the tool invocation", async () => {
    const app = new McpApplication("test");
    app.registerTool(whoAmITool);

    const ctx = McpTestContext.withApp(app);
    ctx.asUser({ id: "u1", roles: ["admin"] });

    const result = await ctx.callTool("who_am_i_tool", { _x: "test" });
    expect(result).toBe("ok");
  });

  it("middlewareTrace records middleware names", async () => {
    const app = new McpApplication("test");
    app.registerTool(simpleTool);

    const ctx = McpTestContext.withApp(app);
    await ctx.callTool("simple_tool", { x: "hello" });

    expect(ctx.middlewareTrace).toContain("ValidationMiddleware");
  });

  it("validation runs and rejects invalid args", async () => {
    const app = new McpApplication("test");
    app.registerTool(strictTool);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("strict_tool", { orderId: "INVALID" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("mock isolation: different contexts don't share mocks", async () => {
    const app = new McpApplication("test");
    app.register(FakeRepository);
    app.registerTool(getData2Tool);

    const ctx1 = McpTestContext.withApp(app);
    ctx1.mock(FakeRepository, new MockRepository());

    const ctx2 = McpTestContext.withApp(app);

    const r1 = await ctx1.callTool("get_data2_tool", { id: "x" }) as { value: string };
    const r2 = await ctx2.callTool("get_data2_tool", { id: "x" }) as { value: string };

    expect(r1.value).toBe("mocked");
    expect(r2.value).toBe("real");
  });
});
