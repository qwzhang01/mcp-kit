/**
 * Tests for class-level decorators: @McpTools, @McpTool, @McpParam, @McpInject
 * and McpApplication.registerTools().
 *
 * We use manual decorator application (calling decorator factories directly)
 * because vitest's esbuild transform doesn't support emitDecoratorMetadata.
 */
import "reflect-metadata";
import { describe, it, expect, beforeEach } from "vitest";
import { z } from "zod";
import {
  McpTools,
  McpTool,
  McpParam,
  McpInject,
  isToolsClass,
  TOOLS_CLASS_META_KEY,
} from "../src/class-decorators.js";
import { buildToolDescriptor } from "../src/decorators.js";
import { McpApplication } from "../src/application.js";
import { ErrorCodes } from "../src/errors.js";

// ─── Helper: apply class decorators manually ──────────────────────────────────

function applyMcpTools(cls: Function): void { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  McpTools()(cls);
}

function applyMcpTool(fn: Function, options: Parameters<typeof McpTool>[0]): void { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  McpTool(options)(fn);
}

function applyMcpParam(
  fn: Function, // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  index: number,
  schema: z.ZodTypeAny,
  options?: Parameters<typeof McpParam>[1]
): void {
  McpParam(schema, options)(fn, undefined, index);
}

function applyMcpInject(fn: Function, index: number, token: Function): void { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  const existing: unknown[] = Reflect.getMetadata("design:paramtypes", fn) ?? [];
  while (existing.length <= index) existing.push(undefined);
  existing[index] = token;
  Reflect.defineMetadata("design:paramtypes", existing, fn);
  McpInject()(fn, undefined, index);
}

// ─── Fixture classes ──────────────────────────────────────────────────────────

export class OrderRepository {
  find(id: string) { return { id, status: "shipped" }; }
}

// Build a fresh OrderTools class for each test to avoid cross-test pollution
function buildOrderToolsClass() {
  class OrderTools {
    async getOrder(id: string) { return { id }; }
    async listOrders(status: string) { return [{ id: "1", status }]; }
    async notATool() { return "ignored"; }
  }

  applyMcpTools(OrderTools);
  applyMcpParam(OrderTools.prototype.getOrder, 0, z.string(), { description: "Order ID" });
  applyMcpTool(OrderTools.prototype.getOrder, { description: "Get an order by ID" });
  applyMcpParam(OrderTools.prototype.listOrders, 0, z.string().optional());
  applyMcpTool(OrderTools.prototype.listOrders, { description: "List all orders" });
  // notATool is intentionally NOT decorated with @McpTool

  return OrderTools;
}

function buildInjectToolsClass() {
  class InjectTools {
    async getData(id: string, _repo: OrderRepository) { return { id }; }
  }

  applyMcpTools(InjectTools);
  applyMcpParam(InjectTools.prototype.getData, 0, z.string());
  applyMcpInject(InjectTools.prototype.getData, 1, OrderRepository);
  applyMcpTool(InjectTools.prototype.getData, { description: "Get data with injection" });

  return InjectTools;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("@McpTools decorator", () => {
  it("marks a class with TOOLS_CLASS_META_KEY metadata", () => {
    class MyTools {}
    applyMcpTools(MyTools);
    expect(Reflect.hasOwnMetadata(TOOLS_CLASS_META_KEY, MyTools)).toBe(true);
  });

  it("isToolsClass returns true for decorated class", () => {
    class MyTools {}
    applyMcpTools(MyTools);
    expect(isToolsClass(MyTools)).toBe(true);
  });

  it("isToolsClass returns false for undecorated class", () => {
    class NotTools {}
    expect(isToolsClass(NotTools)).toBe(false);
  });

  it("does not affect class instantiation", () => {
    class MyTools {
      greet() { return "hello"; }
    }
    applyMcpTools(MyTools);
    const instance = new MyTools();
    expect(instance.greet()).toBe("hello");
  });
});

describe("@McpTool decorator", () => {
  it("is an alias for @Tool — buildToolDescriptor works on McpTool-decorated method", () => {
    async function myMethod(name: string) { return name; }
    applyMcpParam(myMethod, 0, z.string());
    applyMcpTool(myMethod, { description: "My method tool" });

    const descriptor = buildToolDescriptor(myMethod);
    expect(descriptor.description).toBe("My method tool");
    expect(descriptor.name).toBe("my_method");
  });

  it("throws MCPKIT-CORE-002 when description is missing", () => {
    async function badMethod(x: string) { return x; }
    expect(() =>
      applyMcpTool(badMethod, { description: "" } as Parameters<typeof McpTool>[0])
    ).toThrow(expect.objectContaining({ code: ErrorCodes.TOOL_DESCRIPTION_MISSING }));
  });
});

describe("@McpParam decorator", () => {
  it("is an alias for @Param — appears in input_schema", () => {
    async function myMethod(orderId: string) { return orderId; }
    applyMcpParam(myMethod, 0, z.string(), { description: "The order ID" });
    applyMcpTool(myMethod, { description: "Get order" });

    const descriptor = buildToolDescriptor(myMethod);
    expect(descriptor.input_schema.properties).toHaveProperty("orderId");
    const prop = descriptor.input_schema.properties["orderId"] as Record<string, unknown>;
    expect(prop["description"]).toBe("The order ID");
  });

  it("validates input at runtime via McpApplication", async () => {
    async function strictMethod(id: string) { return id; }
    applyMcpParam(strictMethod, 0, z.string().regex(/^O\d+$/));
    applyMcpTool(strictMethod, { description: "Strict method" });

    const app = new McpApplication("test");
    app.registerTool(strictMethod);

    await expect(app._callTool("strict_method", { id: "invalid" })).rejects.toThrow(
      expect.objectContaining({ code: ErrorCodes.VALIDATION_FAILED })
    );
  });
});

describe("@McpInject decorator", () => {
  it("is an alias for @Inject — excluded from input_schema", () => {
    const InjectTools = buildInjectToolsClass();
    const method = InjectTools.prototype.getData as Function; // eslint-disable-line @typescript-eslint/no-unsafe-function-type
    const descriptor = buildToolDescriptor(method);

    expect(descriptor.input_schema.properties).toHaveProperty("id");
    expect(descriptor.input_schema.properties).not.toHaveProperty("_repo");
  });

  it("injects dependency at runtime via McpApplication", async () => {
    const InjectTools = buildInjectToolsClass();
    const method = InjectTools.prototype.getData as Function; // eslint-disable-line @typescript-eslint/no-unsafe-function-type

    const app = new McpApplication("test");
    app.register(OrderRepository);
    app.registerTool(method);

    const result = await app._callTool("get_data", { id: "O123" });
    expect(result).toEqual({ id: "O123" });
  });
});

describe("McpApplication.registerTools()", () => {
  let app: McpApplication;

  beforeEach(() => {
    app = new McpApplication("test");
  });

  it("registers all @McpTool methods from a @McpTools class", () => {
    const OrderTools = buildOrderToolsClass();
    app.registerTools(OrderTools);

    const descriptors = app.getAllToolDescriptors();
    const names = descriptors.map((d) => d.name);
    expect(names).toContain("get_order");
    expect(names).toContain("list_orders");
  });

  it("does NOT register methods without @McpTool", () => {
    const OrderTools = buildOrderToolsClass();
    app.registerTools(OrderTools);

    const names = app.getAllToolDescriptors().map((d) => d.name);
    expect(names).not.toContain("not_a_tool");
  });

  it("returns this for chaining", () => {
    const OrderTools = buildOrderToolsClass();
    const result = app.registerTools(OrderTools);
    expect(result).toBe(app);
  });

  it("throws MCPKIT-CORE-005 when class is not decorated with @McpTools", () => {
    class UnmarkedTools {
      async doSomething() { return "ok"; }
    }

    expect(() => app.registerTools(UnmarkedTools)).toThrow(
      expect.objectContaining({ code: ErrorCodes.TOOLS_CLASS_NOT_MARKED })
    );
  });

  it("throws MCPKIT-CORE-001 on tool name conflict", () => {
    const OrderTools = buildOrderToolsClass();
    app.registerTools(OrderTools);

    // Register again — should conflict
    const OrderTools2 = buildOrderToolsClass();
    expect(() => app.registerTools(OrderTools2)).toThrow(
      expect.objectContaining({ code: ErrorCodes.TOOL_NAME_CONFLICT })
    );
  });

  it("registers 0 tools when class has no @McpTool methods", () => {
    class EmptyTools {}
    applyMcpTools(EmptyTools);

    app.registerTools(EmptyTools);
    expect(app.getAllToolDescriptors()).toHaveLength(0);
  });

  it("executes registered class method tools correctly", async () => {
    const OrderTools = buildOrderToolsClass();
    app.registerTools(OrderTools);

    const result = await app._callTool("get_order", { id: "O001" });
    expect(result).toEqual({ id: "O001" });
  });
});
