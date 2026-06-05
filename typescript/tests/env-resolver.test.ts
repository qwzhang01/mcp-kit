import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveEnvPlaceholders } from "../src/config/env-resolver.js";
import { MCPKitError, ErrorCodes } from "../src/errors.js";

describe("resolveEnvPlaceholders", () => {
  const originalEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    // Snapshot relevant env vars
    const keys = [
      "MCP_TEST_PORT",
      "MCP_TEST_URL",
      "MCP_TEST_HOST",
      "MCP_TEST_LEVEL",
      "MCP_TEST_BOOL",
      "MCP_TEST_NUM",
    ];
    for (const k of keys) {
      originalEnv[k] = process.env[k];
    }
  });

  afterEach(() => {
    // Restore env vars
    for (const [k, v] of Object.entries(originalEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  // ─── Basic ${VAR} resolution ──────────────────────────────────────────────

  it("resolves ${VAR} when env var is set", () => {
    process.env.MCP_TEST_PORT = "8080";
    const result = resolveEnvPlaceholders({ port: "${MCP_TEST_PORT}" });
    expect(result).toEqual({ port: 8080 });
  });

  it("throws MCPKIT-CFG-005 when required env var is missing", () => {
    delete process.env.MCP_TEST_URL;
    expect(() => resolveEnvPlaceholders({ url: "${MCP_TEST_URL}" })).toThrow(
      expect.objectContaining({
        code: "MCPKIT-CFG-005",
        message: expect.stringContaining("MCP_TEST_URL"),
      })
    );
  });

  // ─── ${VAR:default} resolution ────────────────────────────────────────────

  it("uses env var value when set, ignoring default", () => {
    process.env.MCP_TEST_PORT = "8080";
    const result = resolveEnvPlaceholders({ port: "${MCP_TEST_PORT:3000}" });
    expect(result).toEqual({ port: 8080 });
  });

  it("uses default value when env var is not set", () => {
    delete process.env.MCP_TEST_PORT;
    const result = resolveEnvPlaceholders({ port: "${MCP_TEST_PORT:3000}" });
    expect(result).toEqual({ port: 3000 });
  });

  it("uses empty string default with ${VAR:}", () => {
    delete process.env.MCP_TEST_HOST;
    const result = resolveEnvPlaceholders({ host: "${MCP_TEST_HOST:}" });
    expect(result).toEqual({ host: "" });
  });

  // ─── Type coercion ───────────────────────────────────────────────────────

  it("coerces numeric env var to number when placeholder is the entire value", () => {
    process.env.MCP_TEST_NUM = "42";
    const result = resolveEnvPlaceholders({ count: "${MCP_TEST_NUM}" });
    expect(result).toEqual({ count: 42 });
  });

  it("coerces boolean env var to boolean when placeholder is the entire value", () => {
    process.env.MCP_TEST_BOOL = "true";
    const result = resolveEnvPlaceholders({ enabled: "${MCP_TEST_BOOL}" });
    expect(result).toEqual({ enabled: true });
  });

  it("keeps string type when placeholder is embedded in larger string", () => {
    process.env.MCP_TEST_HOST = "localhost";
    const result = resolveEnvPlaceholders({ url: "http://${MCP_TEST_HOST}:3000" });
    expect(result).toEqual({ url: "http://localhost:3000" });
  });

  // ─── Nested objects ──────────────────────────────────────────────────────

  it("resolves placeholders in nested objects", () => {
    process.env.MCP_TEST_URL = "redis://localhost:6379";
    const result = resolveEnvPlaceholders({
      cache: { url: "${MCP_TEST_URL}", ttl: 60 },
    });
    expect(result).toEqual({ cache: { url: "redis://localhost:6379", ttl: 60 } });
  });

  it("resolves placeholders in arrays", () => {
    process.env.MCP_TEST_HOST = "0.0.0.0";
    const result = resolveEnvPlaceholders({
      hosts: ["${MCP_TEST_HOST}", "localhost"],
    });
    expect(result).toEqual({ hosts: ["0.0.0.0", "localhost"] });
  });

  // ─── No placeholders ────────────────────────────────────────────────────

  it("returns unchanged value when no placeholders", () => {
    const result = resolveEnvPlaceholders({ name: "test", count: 5 });
    expect(result).toEqual({ name: "test", count: 5 });
  });

  it("returns null and undefined as-is", () => {
    const result = resolveEnvPlaceholders({ a: null, b: undefined });
    expect(result).toEqual({ a: null, b: undefined });
  });

  // ─── Multiple placeholders in one string ─────────────────────────────────

  it("resolves multiple placeholders in a single string", () => {
    process.env.MCP_TEST_HOST = "db.example.com";
    process.env.MCP_TEST_PORT = "5432";
    const result = resolveEnvPlaceholders({
      url: "postgresql://${MCP_TEST_HOST}:${MCP_TEST_PORT}/mydb",
    });
    expect(result).toEqual({ url: "postgresql://db.example.com:5432/mydb" });
  });

  // ─── Default value with colons ──────────────────────────────────────────

  it("supports default value containing colons", () => {
    delete process.env.MCP_TEST_URL;
    const result = resolveEnvPlaceholders({
      url: "${MCP_TEST_URL:redis://localhost:6379}",
    });
    expect(result).toEqual({ url: "redis://localhost:6379" });
  });
});
