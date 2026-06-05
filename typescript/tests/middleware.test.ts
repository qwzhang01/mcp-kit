import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import {
  MiddlewarePipeline,
  ValidationMiddleware,
  type Middleware,
} from "../src/middleware.js";
import type { ToolContext } from "../src/types.js";
import { createToolContext } from "../src/types.js";
import { ErrorCodes } from "../src/errors.js";
import type { ToolDescriptor } from "../src/types.js";

function makeCtx(args: Record<string, unknown> = {}): ToolContext {
  const descriptor: ToolDescriptor = {
    name: "test_tool",
    description: "Test",
    input_schema: {
      type: "object",
      properties: {},
    },
  };
  return createToolContext(descriptor, args);
}

describe("MiddlewarePipeline", () => {
  it("executes middlewares in order (ascending by order)", async () => {
    const log: string[] = [];

    const m1: Middleware = {
      order: 20,
      name: "m1",
      async execute(ctx, next) {
        log.push("m1-before");
        const result = await next();
        log.push("m1-after");
        return result;
      },
    };

    const m2: Middleware = {
      order: 10,
      name: "m2",
      async execute(ctx, next) {
        log.push("m2-before");
        const result = await next();
        log.push("m2-after");
        return result;
      },
    };

    const pipeline = new MiddlewarePipeline([m1, m2]);
    await pipeline.execute(makeCtx(), async () => {
      log.push("handler");
      return "done";
    });

    // m2 (order=10) is outer, m1 (order=20) is inner
    expect(log).toEqual(["m2-before", "m1-before", "handler", "m1-after", "m2-after"]);
  });

  it("passes context through the chain", async () => {
    const m: Middleware = {
      order: 1,
      async execute(ctx, next) {
        ctx.attributes.set("key", "value");
        return next();
      },
    };

    const pipeline = new MiddlewarePipeline([m]);
    const ctx = makeCtx();
    await pipeline.execute(ctx, async (c) => {
      expect(c.attributes.get("key")).toBe("value");
      return null;
    });
  });

  it("middleware can catch and transform errors from inner layers", async () => {
    const errorCatcher: Middleware = {
      order: 1,
      name: "catcher",
      async execute(ctx, next) {
        try {
          return await next();
        } catch (err) {
          return { caught: true, message: (err as Error).message };
        }
      },
    };

    const thrower: Middleware = {
      order: 2,
      name: "thrower",
      async execute(_ctx, _next) {
        throw new Error("inner error");
      },
    };

    const pipeline = new MiddlewarePipeline([errorCatcher, thrower]);
    const result = await pipeline.execute(makeCtx(), async () => "unreachable");
    expect(result).toEqual({ caught: true, message: "inner error" });
  });

  it("getMiddlewareNames returns names in execution order", () => {
    const m1: Middleware = { order: 20, name: "m1", execute: async (_, n) => n() };
    const m2: Middleware = { order: 10, name: "m2", execute: async (_, n) => n() };
    const pipeline = new MiddlewarePipeline([m1, m2]);
    expect(pipeline.getMiddlewareNames()).toEqual(["m2", "m1"]);
  });
});

describe("ValidationMiddleware", () => {
  function makeValidationCtx(
    toolName: string,
    args: Record<string, unknown>
  ): ToolContext {
    const descriptor: ToolDescriptor = {
      name: toolName,
      description: "Test",
      input_schema: { type: "object", properties: {} },
    };
    return createToolContext(descriptor, args);
  }

  it("passes valid args and calls next()", async () => {
    const schema = z.object({ name: z.string() });
    const schemas = new Map([["test_tool", schema]]);
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("test_tool", { name: "Alice" });
    const next = vi.fn().mockResolvedValue("ok");
    await mw.execute(ctx, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("replaces ctx.args with parsed output (includes defaults)", async () => {
    const schema = z.object({ status: z.string().default("ALL") });
    const schemas = new Map([["test_tool", schema]]);
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("test_tool", {});
    await mw.execute(ctx, async () => null);
    expect(ctx.args["status"]).toBe("ALL");
  });

  it("applies coerce type conversion", async () => {
    const schema = z.object({ count: z.coerce.number() });
    const schemas = new Map([["test_tool", schema]]);
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("test_tool", { count: "42" });
    await mw.execute(ctx, async () => null);
    expect(ctx.args["count"]).toBe(42);
  });

  it("throws MCPKIT-VAL-001 on type error", async () => {
    const schema = z.object({ count: z.number() });
    const schemas = new Map([["test_tool", schema]]);
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("test_tool", { count: "not-a-number" });
    await expect(mw.execute(ctx, async () => null)).rejects.toMatchObject({
      code: ErrorCodes.VALIDATION_FAILED,
    });
  });

  it("throws MCPKIT-VAL-001 on regex mismatch", async () => {
    const schema = z.object({ orderId: z.string().regex(/^O\d{10}$/) });
    const schemas = new Map([["test_tool", schema]]);
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("test_tool", { orderId: "INVALID" });
    await expect(mw.execute(ctx, async () => null)).rejects.toMatchObject({
      code: ErrorCodes.VALIDATION_FAILED,
    });
  });

  it("throws MCPKIT-VAL-001 on missing required field", async () => {
    const schema = z.object({ orderId: z.string() });
    const schemas = new Map([["test_tool", schema]]);
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("test_tool", {});
    const err = await mw.execute(ctx, async () => null).catch((e) => e);
    expect(err.code).toBe(ErrorCodes.VALIDATION_FAILED);
    const issues = (err.details as { issues: Array<{ path: string[] }> }).issues;
    expect(issues.some((i) => i.path.includes("orderId"))).toBe(true);
  });

  it("skips validation for tools without schema", async () => {
    const schemas = new Map<string, z.ZodObject<z.ZodRawShape>>();
    const mw = new ValidationMiddleware(schemas);

    const ctx = makeValidationCtx("unknown_tool", { anything: "goes" });
    const next = vi.fn().mockResolvedValue("ok");
    await mw.execute(ctx, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
