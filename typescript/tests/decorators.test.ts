import "reflect-metadata";
import { describe, it, expect } from "vitest";
import {
  buildToolDescriptor,
  toSnakeCase,
} from "../src/decorators.js";
import { ErrorCodes } from "../src/errors.js";
import {
  getOrderTool,
  getOrderExplicitName,
  testToolMultiParam,
  testOptionalTool,
  testDefaultTool,
  testInjectTool,
  testDescTool,
} from "./fixtures/tools.js";

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("toSnakeCase", () => {
  it("converts camelCase to snake_case", () => {
    expect(toSnakeCase("getOrder")).toBe("get_order");
    expect(toSnakeCase("listOrders")).toBe("list_orders");
    expect(toSnakeCase("echo")).toBe("echo");
  });

  it("converts PascalCase to snake_case", () => {
    expect(toSnakeCase("GetOrder")).toBe("get_order");
    expect(toSnakeCase("OrderService")).toBe("order_service");
  });

  it("handles single word", () => {
    expect(toSnakeCase("echo")).toBe("echo");
    expect(toSnakeCase("Echo")).toBe("echo");
  });
});

describe("buildToolDescriptor", () => {
  it("builds descriptor with camelCase → snake_case name conversion", () => {
    const descriptor = buildToolDescriptor(getOrderTool);
    expect(descriptor.name).toBe("get_order_tool");
    expect(descriptor.description).toBe("Get an order by ID");
  });

  it("uses explicit name when provided", () => {
    const descriptor = buildToolDescriptor(getOrderExplicitName);
    expect(descriptor.name).toBe("query_order");
  });

  it("generates correct input_schema with required fields", () => {
    const descriptor = buildToolDescriptor(testToolMultiParam);
    expect(descriptor.input_schema.type).toBe("object");
    expect(descriptor.input_schema.properties).toHaveProperty("name");
    expect(descriptor.input_schema.properties).toHaveProperty("count");
    expect(descriptor.input_schema.required).toContain("name");
    expect(descriptor.input_schema.required).toContain("count");
  });

  it("marks optional params as not required", () => {
    const descriptor = buildToolDescriptor(testOptionalTool);
    expect(descriptor.input_schema.required ?? []).not.toContain("status");
  });

  it("marks params with default as not required", () => {
    const descriptor = buildToolDescriptor(testDefaultTool);
    expect(descriptor.input_schema.required ?? []).not.toContain("status");
  });

  it("excludes @Inject params from input_schema", () => {
    const descriptor = buildToolDescriptor(testInjectTool);
    expect(descriptor.input_schema.properties).toHaveProperty("name");
    expect(descriptor.input_schema.properties).not.toHaveProperty("_svc");
  });

  it("throws MCPKIT-CORE-002 when function is not decorated with @Tool", () => {
    async function notATool(name: string) { return name; }
    expect(() => buildToolDescriptor(notATool)).toThrow(
      expect.objectContaining({ code: ErrorCodes.TOOL_DESCRIPTION_MISSING })
    );
  });

  it("includes description in parameter schema", () => {
    const descriptor = buildToolDescriptor(testDescTool);
    const nameProp = descriptor.input_schema.properties["name"] as Record<string, unknown>;
    expect(nameProp["description"]).toBe("The name");
  });
});