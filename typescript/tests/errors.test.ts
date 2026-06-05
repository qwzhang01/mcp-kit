import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { MCPKitError, ErrorCodes, toJSONRPCError } from "../src/errors.js";

describe("MCPKitError", () => {
  it("should construct with code and message", () => {
    const err = new MCPKitError(ErrorCodes.TOOL_NOT_FOUND, "Tool not found");
    expect(err.code).toBe("MCPKIT-CORE-004");
    expect(err.message).toBe("Tool not found");
    expect(err.name).toBe("MCPKitError");
    expect(err instanceof Error).toBe(true);
    expect(err instanceof MCPKitError).toBe(true);
  });

  it("should store cause and details", () => {
    const cause = new Error("original");
    const err = new MCPKitError(ErrorCodes.VALIDATION_FAILED, "bad input", {
      cause,
      details: { issues: [{ code: "invalid_type" }] },
    });
    expect(err.cause).toBe(cause);
    expect(err.details).toEqual({ issues: [{ code: "invalid_type" }] });
  });

  it("should maintain prototype chain for instanceof checks", () => {
    const err = new MCPKitError(ErrorCodes.TOOL_NAME_CONFLICT, "conflict");
    expect(err instanceof MCPKitError).toBe(true);
    expect(err instanceof Error).toBe(true);
  });

  describe("toJSONRPCError", () => {
    it("should use -32602 for validation errors", () => {
      const err = new MCPKitError(ErrorCodes.VALIDATION_FAILED, "bad input", {
        details: { issues: [{ code: "invalid_type", path: ["orderId"] }] },
      });
      const rpc = toJSONRPCError(err);
      expect(rpc.code).toBe(-32602);
      expect(rpc.message).toBe("bad input");
      expect(rpc.data.code).toBe("MCPKIT-VAL-001");
      expect(rpc.data.details).toEqual({
        issues: [{ code: "invalid_type", path: ["orderId"] }],
      });
    });

    it("should use -32603 for non-validation errors", () => {
      const err = new MCPKitError(ErrorCodes.TOOL_NOT_FOUND, "not found");
      const rpc = toJSONRPCError(err);
      expect(rpc.code).toBe(-32603);
      expect(rpc.data.code).toBe("MCPKIT-CORE-004");
    });

    it("should omit details when not provided", () => {
      const err = new MCPKitError(ErrorCodes.TOOL_NOT_FOUND, "not found");
      const rpc = toJSONRPCError(err);
      expect("details" in rpc.data).toBe(false);
    });
  });
});
