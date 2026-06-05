import { describe, it, expect } from "vitest";
import {
  validateDeployConfig,
  assertDeployReady,
  type DeployTarget,
} from "../src/config/deploy-validator.js";
import type { McpYamlConfig } from "../src/yaml-config.js";
import { MCPKitError, ErrorCodes } from "../src/errors.js";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const minimalConfig: McpYamlConfig = {
  app: { name: "test-service", version: "1.0.0" },
  server: { transports: ["streamable_http"] },
};

const productionReadyConfig: McpYamlConfig = {
  app: { name: "test-service", version: "1.0.0" },
  server: { transports: ["streamable_http"] },
  auth: {
    strategies: [{ type: "jwt", jwksUri: "https://auth.example.com/.well-known/jwks.json" }],
  },
  observability: { enabled: true, logLevel: "info" },
  audit: { enabled: true },
  sandbox: { defaultTimeout: "30s", readOnly: true },
};

const insecureConfig: McpYamlConfig = {
  app: { name: "test-service" },
  server: { transports: ["stdio"] },
  auth: {
    strategies: [
      {
        type: "api-key",
        keys: { "hardcoded-key": { id: "admin", roles: ["admin"] } },
      },
    ],
  },
  observability: { enabled: true, logLevel: "debug" },
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("validateDeployConfig", () => {
  // ─── Required fields ───────────────────────────────────────────────────

  it("errors when app.name is missing", () => {
    const config: McpYamlConfig = {};
    const result = validateDeployConfig(config);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "error",
        rule: "required-app-name",
      })
    );
  });

  it("warns when app.version is missing", () => {
    const config: McpYamlConfig = { app: { name: "test" } };
    const result = validateDeployConfig(config);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "recommended-app-version",
      })
    );
  });

  // ─── Transport validation ──────────────────────────────────────────────

  it("warns about default stdio for container targets", () => {
    const config: McpYamlConfig = { app: { name: "test", version: "1.0" } };
    const result = validateDeployConfig(config, "docker");
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "stdio-not-ideal-for-containers",
      })
    );
  });

  it("info about explicit stdio in container", () => {
    const config: McpYamlConfig = {
      app: { name: "test", version: "1.0" },
      server: { transports: ["stdio"] },
    };
    const result = validateDeployConfig(config, "k8s");
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "info",
        rule: "stdio-in-container",
      })
    );
  });

  // ─── Auth validation ───────────────────────────────────────────────────

  it("warns about hardcoded API keys", () => {
    const result = validateDeployConfig(insecureConfig);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "api-key-in-config",
      })
    );
  });

  it("warns about JWT secret in config", () => {
    const config: McpYamlConfig = {
      app: { name: "test", version: "1.0" },
      auth: {
        strategies: [{ type: "jwt", secret: "my-secret-key" }],
      },
    };
    const result = validateDeployConfig(config);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "jwt-secret-in-config",
      })
    );
  });

  it("warns when no auth is configured", () => {
    const result = validateDeployConfig(minimalConfig);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "no-auth-configured",
      })
    );
  });

  // ─── Observability validation ──────────────────────────────────────────

  it("warns when observability is not enabled", () => {
    const result = validateDeployConfig(minimalConfig);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "observability-not-enabled",
      })
    );
  });

  it("warns about debug log level", () => {
    const result = validateDeployConfig(insecureConfig);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "warning",
        rule: "debug-log-in-production",
      })
    );
  });

  // ─── Sandbox validation ───────────────────────────────────────────────

  it("info when sandbox is not read-only", () => {
    const config: McpYamlConfig = {
      ...minimalConfig,
      sandbox: { readOnly: false },
    };
    const result = validateDeployConfig(config);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        level: "info",
        rule: "sandbox-not-readonly",
      })
    );
  });

  // ─── Production-ready config ───────────────────────────────────────────

  it("passes production-ready config with minimal warnings", () => {
    const result = validateDeployConfig(productionReadyConfig);
    expect(result.valid).toBe(true);
    expect(result.summary.errors).toBe(0);
  });

  // ─── Summary ──────────────────────────────────────────────────────────

  it("correctly counts issues by severity", () => {
    const result = validateDeployConfig(insecureConfig);
    expect(result.summary.errors).toBeGreaterThanOrEqual(0);
    expect(result.summary.warnings).toBeGreaterThanOrEqual(0);
    expect(result.summary.info).toBeGreaterThanOrEqual(0);
    expect(
      result.summary.errors + result.summary.warnings + result.summary.info
    ).toBe(result.issues.length);
  });
});

describe("assertDeployReady", () => {
  it("does not throw for valid config", () => {
    expect(() => assertDeployReady(productionReadyConfig)).not.toThrow();
  });

  it("throws MCPKitError for invalid config", () => {
    const config: McpYamlConfig = {};
    expect(() => assertDeployReady(config)).toThrow(MCPKitError);
  });

  it("throws with VALIDATION_FAILED code", () => {
    const config: McpYamlConfig = {};
    try {
      assertDeployReady(config);
    } catch (err) {
      expect(err).toBeInstanceOf(MCPKitError);
      expect((err as MCPKitError).code).toBe(ErrorCodes.VALIDATION_FAILED);
    }
  });
});
