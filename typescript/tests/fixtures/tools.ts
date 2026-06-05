/**
 * Pre-decorated tool functions for use in tests.
 *
 * We use manual decorator application (calling decorator factories directly)
 * instead of decorator syntax, because vitest's esbuild transform doesn't
 * support emitDecoratorMetadata for parameter decorators.
 */
import "reflect-metadata";
import { z } from "zod";
import { Tool, Param, Inject } from "../../src/decorators.js";

// ─── Helper: apply decorators manually ────────────────────────────────────────

function applyTool(fn: Function, options: Parameters<typeof Tool>[0]): void { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  Tool(options)(fn);
}

function applyParam(
  fn: Function, // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  index: number,
  schema: z.ZodTypeAny,
  options?: Parameters<typeof Param>[1]
): void {
  Param(schema, options)(fn, undefined, index);
}

function applyInject(fn: Function, index: number, token: Function): void { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  // Manually set design:paramtypes so @Inject can read the token
  const existing: unknown[] = Reflect.getMetadata("design:paramtypes", fn) ?? [];
  while (existing.length <= index) existing.push(undefined);
  existing[index] = token;
  Reflect.defineMetadata("design:paramtypes", existing, fn);
  Inject()(fn, undefined, index);
}

// ─── Shared dependencies ──────────────────────────────────────────────────────

export class MyService {}

export class FakeRepository {
  getData(id: string) {
    return { id, value: "real" };
  }
}

export class MockRepository {
  getData(id: string) {
    return { id, value: "mocked" };
  }
}

// ─── Decorator test fixtures ──────────────────────────────────────────────────

export async function getOrderTool(orderId: string) { return orderId; }
applyParam(getOrderTool, 0, z.string(), { description: "Order ID" });
applyTool(getOrderTool, { description: "Get an order by ID" });

export async function getOrderExplicitName(orderId: string) { return orderId; }
applyParam(getOrderExplicitName, 0, z.string());
applyTool(getOrderExplicitName, { name: "query_order", description: "Query order" });

export async function testToolMultiParam(name: string, count: number) { return { name, count }; }
applyParam(testToolMultiParam, 0, z.string().min(1), { description: "A string param" });
applyParam(testToolMultiParam, 1, z.number());
applyTool(testToolMultiParam, { description: "Test tool" });

export async function testOptionalTool(status: string | undefined) { return status; }
applyParam(testOptionalTool, 0, z.string().optional());
applyTool(testOptionalTool, { description: "Test optional" });

export async function testDefaultTool(status: string) { return status; }
applyParam(testDefaultTool, 0, z.string().default("ALL"));
applyTool(testDefaultTool, { description: "Test default" });

export async function testInjectTool(name: string, _svc: MyService) { return name; }
applyParam(testInjectTool, 0, z.string());
applyInject(testInjectTool, 1, MyService);
applyTool(testInjectTool, { description: "Test inject" });

export async function testDescTool(name: string) { return name; }
applyParam(testDescTool, 0, z.string(), { description: "The name" });
applyTool(testDescTool, { description: "Test desc" });

// ─── Application test fixtures ────────────────────────────────────────────────

export async function echoTool(msg: string) { return `echo: ${msg}`; }
applyParam(echoTool, 0, z.string());
applyTool(echoTool, { description: "Echo a message" });

export async function dupTool(x: string) { return x; }
applyParam(dupTool, 0, z.string());
applyTool(dupTool, { description: "Duplicate tool" });

export async function toolA(x: string) { return x; }
applyParam(toolA, 0, z.string());
applyTool(toolA, { description: "Tool A" });

export async function toolB(n: number) { return n; }
applyParam(toolB, 0, z.number());
applyTool(toolB, { description: "Tool B" });

// ─── Testing test fixtures ────────────────────────────────────────────────────

export async function echoTestTool(msg: string) { return `echo: ${msg}`; }
applyParam(echoTestTool, 0, z.string());
applyTool(echoTestTool, { description: "Echo" });

export async function getDataTool(id: string, repo: FakeRepository) {
  return repo.getData(id);
}
applyParam(getDataTool, 0, z.string());
applyInject(getDataTool, 1, FakeRepository);
applyTool(getDataTool, { description: "Get data" });

export async function whoAmITool(_x: string) { return "ok"; }
applyParam(whoAmITool, 0, z.string());
applyTool(whoAmITool, { description: "Who am I" });

export async function simpleTool(x: string) { return x; }
applyParam(simpleTool, 0, z.string());
applyTool(simpleTool, { description: "Simple" });

export async function strictTool(orderId: string) { return orderId; }
applyParam(strictTool, 0, z.string().regex(/^O\d{10}$/));
applyTool(strictTool, { description: "Strict" });

export async function getData2Tool(id: string, repo: FakeRepository) {
  return repo.getData(id);
}
applyParam(getData2Tool, 0, z.string());
applyInject(getData2Tool, 1, FakeRepository);
applyTool(getData2Tool, { description: "Get data 2" });
