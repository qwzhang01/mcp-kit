/**
 * Tests for config-middleware-factory.ts
 *
 * Covers:
 * - Auth middleware factory (api-key, jwt, custom, composite)
 * - Rate limit middleware factory
 * - Audit middleware factory (console, file, custom sinks)
 * - Observability middleware factory
 * - Sandbox middleware factory
 * - Unified createMiddlewaresFromConfig
 * - Middleware ordering in McpApplication._buildMiddlewares
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createAuthMiddleware,
  createRateLimitMiddleware,
  createAuditMiddleware,
  createObservabilityMiddleware,
  createSandboxMiddleware,
  createMiddlewaresFromConfig,
} from "../src/config-middleware-factory.js";
import type {
  McpYamlAuthConfig,
  McpYamlRateLimitConfig,
  McpYamlAuditConfig,
  McpYamlObservabilityConfig,
  McpYamlSandboxConfig,
} from "../src/yaml-config.js";
import { MCPKitError, ErrorCodes } from "../src/errors.js";

// ─── Auth middleware factory ──────────────────────────────────────────────────

describe("createAuthMiddleware", () => {
  it("creates AuthMiddleware with api-key strategy", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [
        {
          type: "api-key",
          keys: {
            "test-key-1": { id: "user1", roles: ["admin"] },
            "test-key-2": { id: "user2", roles: ["viewer"], tenantId: "tenant-a" },
          },
        },
      ],
    };

    const middleware = await createAuthMiddleware(config);
    expect(middleware.name).toBe("AuthMiddleware");
    expect(middleware.order).toBe(10);
  });

  it("creates AuthMiddleware with jwt strategy", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [
        {
          type: "jwt",
          secret: "my-secret",
          audience: "my-api",
          requiredClaims: ["sub", "iat"],
        },
      ],
    };

    const middleware = await createAuthMiddleware(config);
    expect(middleware.name).toBe("AuthMiddleware");
    expect(middleware.order).toBe(10);
  });

  it("creates AuthMiddleware with composite strategy (api-key + jwt)", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [
        {
          type: "api-key",
          keys: { "key-1": { id: "user1" } },
        },
        {
          type: "jwt",
          secret: "my-secret",
        },
      ],
    };

    const middleware = await createAuthMiddleware(config);
    expect(middleware.name).toBe("AuthMiddleware");
  });

  it("throws when no strategies defined", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [],
    };

    await expect(createAuthMiddleware(config)).rejects.toThrow(MCPKitError);
    await expect(createAuthMiddleware(config)).rejects.toThrow("no strategies");
  });

  it("throws for api-key strategy without keys", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [{ type: "api-key" }],
    };

    await expect(createAuthMiddleware(config)).rejects.toThrow(MCPKitError);
    await expect(createAuthMiddleware(config)).rejects.toThrow("at least one key");
  });

  it("throws for jwt strategy without secret or jwksUri", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [{ type: "jwt" }],
    };

    await expect(createAuthMiddleware(config)).rejects.toThrow(MCPKitError);
    await expect(createAuthMiddleware(config)).rejects.toThrow("`secret` or `jwksUri`");
  });

  it("throws for oauth2 strategy (not yet supported)", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [{ type: "oauth2" }],
    };

    await expect(createAuthMiddleware(config)).rejects.toThrow(MCPKitError);
    await expect(createAuthMiddleware(config)).rejects.toThrow("OAuth2");
  });

  it("throws for custom strategy without class", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [{ type: "custom" }],
    };

    await expect(createAuthMiddleware(config)).rejects.toThrow(MCPKitError);
    await expect(createAuthMiddleware(config)).rejects.toThrow("class");
  });

  it("throws for unknown strategy type", async () => {
    const config: McpYamlAuthConfig = {
      strategies: [{ type: "unknown" as "api-key" }],
    };

    await expect(createAuthMiddleware(config)).rejects.toThrow(MCPKitError);
    await expect(createAuthMiddleware(config)).rejects.toThrow("Unknown auth strategy type");
  });
});

// ─── Rate limit middleware factory ────────────────────────────────────────────

describe("createRateLimitMiddleware", () => {
  it("creates RateLimitMiddleware from config", async () => {
    const config: McpYamlRateLimitConfig = {
      global: { perMinute: 1000 },
      user: { perMinute: 100 },
      tenant: { perDay: 50000 },
    };

    const middleware = await createRateLimitMiddleware(config);
    expect(middleware.name).toBe("RateLimitMiddleware");
    expect(middleware.order).toBe(20);
  });

  it("creates RateLimitMiddleware with empty config", async () => {
    const config: McpYamlRateLimitConfig = {};
    const middleware = await createRateLimitMiddleware(config);
    expect(middleware.name).toBe("RateLimitMiddleware");
  });
});

// ─── Audit middleware factory ─────────────────────────────────────────────────

describe("createAuditMiddleware", () => {
  it("creates AuditMiddleware with console sink", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "console" }],
    };

    const middleware = createAuditMiddleware(config);
    expect(middleware.name).toBe("AuditMiddleware");
    expect(middleware.order).toBe(15);
  });

  it("creates AuditMiddleware with file sink", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "file", path: "/tmp/audit.log" }],
    };

    const middleware = createAuditMiddleware(config);
    expect(middleware.name).toBe("AuditMiddleware");
  });

  it("creates AuditMiddleware with default console sink when no sinks configured", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
    };

    const middleware = createAuditMiddleware(config);
    expect(middleware.name).toBe("AuditMiddleware");
  });

  it("creates AuditMiddleware with hash chain and sampling", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "console" }],
      enableHashChain: true,
      samplingRate: 0.5,
      sensitiveFields: ["password", "token"],
      includeResult: true,
    };

    const middleware = createAuditMiddleware(config);
    expect(middleware.name).toBe("AuditMiddleware");
  });

  it("throws for file sink without path", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "file" }],
    };

    expect(() => createAuditMiddleware(config)).toThrow(MCPKitError);
    expect(() => createAuditMiddleware(config)).toThrow("path");
  });

  it("throws for loki sink (not yet implemented)", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "loki", url: "http://loki:3100" }],
    };

    expect(() => createAuditMiddleware(config)).toThrow(MCPKitError);
    expect(() => createAuditMiddleware(config)).toThrow("loki");
  });

  it("throws for kafka sink (not yet implemented)", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "kafka", brokers: ["kafka:9092"], topic: "audit" }],
    };

    expect(() => createAuditMiddleware(config)).toThrow(MCPKitError);
    expect(() => createAuditMiddleware(config)).toThrow("kafka");
  });

  it("creates AuditMiddleware with custom sink (lazy-loaded)", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "custom", class: "./custom-sink.js#MySink" }],
    };

    const middleware = createAuditMiddleware(config);
    expect(middleware.name).toBe("AuditMiddleware");
  });

  it("throws for custom sink without class", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "custom" }],
    };

    expect(() => createAuditMiddleware(config)).toThrow(MCPKitError);
    expect(() => createAuditMiddleware(config)).toThrow("class");
  });

  it("throws for unknown sink type", () => {
    const config: McpYamlAuditConfig = {
      enabled: true,
      sinks: [{ type: "unknown" as "console" }],
    };

    expect(() => createAuditMiddleware(config)).toThrow(MCPKitError);
    expect(() => createAuditMiddleware(config)).toThrow("Unknown audit sink type");
  });
});

// ─── Observability middleware factory ──────────────────────────────────────────

describe("createObservabilityMiddleware", () => {
  it("creates ObservabilityMiddleware with default config", async () => {
    const config: McpYamlObservabilityConfig = {
      enabled: true,
    };

    const middleware = await createObservabilityMiddleware(config);
    expect(middleware.name).toBe("ObservabilityMiddleware");
    expect(middleware.order).toBe(5);
  });

  it("creates ObservabilityMiddleware with custom log level", async () => {
    const config: McpYamlObservabilityConfig = {
      enabled: true,
      logLevel: "debug",
    };

    const middleware = await createObservabilityMiddleware(config);
    expect(middleware.name).toBe("ObservabilityMiddleware");
  });

  it("creates ObservabilityMiddleware with trace endpoint", async () => {
    const config: McpYamlObservabilityConfig = {
      enabled: true,
      logLevel: "warn",
      traceEndpoint: "http://jaeger:14268/api/traces",
    };

    const middleware = await createObservabilityMiddleware(config);
    expect(middleware.name).toBe("ObservabilityMiddleware");
  });
});

// ─── Sandbox middleware factory ────────────────────────────────────────────────

describe("createSandboxMiddleware", () => {
  it("creates SandboxMiddleware with default config", () => {
    const config: McpYamlSandboxConfig = {};

    const middleware = createSandboxMiddleware(config);
    expect(middleware.name).toBe("SandboxMiddleware");
    expect(middleware.order).toBe(25);
  });

  it("creates SandboxMiddleware with full config", () => {
    const config: McpYamlSandboxConfig = {
      defaultTimeout: "30s",
      globalMaxConcurrency: 10,
      readOnly: true,
      maxInputBytes: 1024 * 1024,
      maxOutputBytes: 10 * 1024 * 1024,
    };

    const middleware = createSandboxMiddleware(config);
    expect(middleware.name).toBe("SandboxMiddleware");
  });
});

// ─── Unified createMiddlewaresFromConfig ──────────────────────────────────────

describe("createMiddlewaresFromConfig", () => {
  it("returns empty array when no config sections provided", async () => {
    const middlewares = await createMiddlewaresFromConfig({});
    expect(middlewares).toEqual([]);
  });

  it("creates only auth middleware when only auth configured", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      auth: {
        strategies: [{ type: "api-key", keys: { "k1": { id: "u1" } } }],
      },
    });

    expect(middlewares).toHaveLength(1);
    expect(middlewares[0].name).toBe("AuthMiddleware");
  });

  it("creates only observability middleware when only observability configured", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      observability: { enabled: true, logLevel: "info" },
    });

    expect(middlewares).toHaveLength(1);
    expect(middlewares[0].name).toBe("ObservabilityMiddleware");
  });

  it("creates all five middlewares when all config sections provided", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      observability: { enabled: true, logLevel: "info" },
      auth: {
        strategies: [{ type: "api-key", keys: { "k1": { id: "u1" } } }],
      },
      audit: { enabled: true, sinks: [{ type: "console" }] },
      rateLimit: { global: { perMinute: 1000 } },
      sandbox: { defaultTimeout: "30s" },
    });

    expect(middlewares).toHaveLength(5);

    // Verify correct order: Observability(5) → Auth(10) → Audit(15) → RateLimit(20) → Sandbox(25)
    const orders = middlewares.map((m) => m.order);
    expect(orders).toEqual([5, 10, 15, 20, 25]);

    const names = middlewares.map((m) => m.name);
    expect(names).toEqual([
      "ObservabilityMiddleware",
      "AuthMiddleware",
      "AuditMiddleware",
      "RateLimitMiddleware",
      "SandboxMiddleware",
    ]);
  });

  it("skips observability when enabled=false", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      observability: { enabled: false, logLevel: "info" },
    });

    expect(middlewares).toHaveLength(0);
  });

  it("skips audit when enabled=false", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      audit: { enabled: false, sinks: [{ type: "console" }] },
    });

    expect(middlewares).toHaveLength(0);
  });

  it("skips auth when no strategies configured", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      auth: { strategies: [] },
    });

    // Empty strategies means no auth middleware created
    expect(middlewares).toHaveLength(0);
  });

  it("skips rateLimit when not provided", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      observability: { enabled: true },
    });

    expect(middlewares).toHaveLength(1);
    expect(middlewares[0].name).toBe("ObservabilityMiddleware");
  });

  it("skips sandbox when not provided", async () => {
    const middlewares = await createMiddlewaresFromConfig({
      rateLimit: { global: { perMinute: 100 } },
    });

    expect(middlewares).toHaveLength(1);
    expect(middlewares[0].name).toBe("RateLimitMiddleware");
  });
});

import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";

// ─── Integration: McpApplication.fromConfig() with middleware ─────────────────

describe("McpApplication.fromConfig middleware integration", () => {
  const tmpDir = join(import.meta.dirname, "__tmp_config_test__");

  beforeEach(() => {
    if (!existsSync(tmpDir)) {
      mkdirSync(tmpDir, { recursive: true });
    }
  });

  it("creates middlewares from full mcp.yaml config", async () => {
    const yamlPath = join(tmpDir, "full-config.yaml");
    writeFileSync(yamlPath, `
app:
  name: test-app
auth:
  strategies:
    - type: api-key
      keys:
        key1:
          id: user1
          roles:
            - admin
observability:
  enabled: true
  logLevel: info
audit:
  enabled: true
  sinks:
    - type: console
rateLimit:
  global:
    perMinute: 100
sandbox:
  defaultTimeout: 30s
`);

    const { McpApplication } = await import("../src/application.js");
    const app = await McpApplication.fromConfig(yamlPath);
    expect(app).toBeDefined();

    const registry = app["middlewareRegistry"];
    const allMiddlewares = registry.getAll();
    const names = allMiddlewares.map((m: { name: string }) => m.name);

    expect(names).toContain("ObservabilityMiddleware");
    expect(names).toContain("AuthMiddleware");
    expect(names).toContain("AuditMiddleware");
    expect(names).toContain("RateLimitMiddleware");
    expect(names).toContain("SandboxMiddleware");

    // Cleanup
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("fromConfig with no cross-cutting config creates no config middlewares", async () => {
    const yamlPath = join(tmpDir, "minimal-config.yaml");
    writeFileSync(yamlPath, `
app:
  name: minimal-app
`);

    const { McpApplication } = await import("../src/application.js");
    const app = await McpApplication.fromConfig(yamlPath);
    const registry = app["middlewareRegistry"];
    const allMiddlewares = registry.getAll();

    const configMiddlewareNames = allMiddlewares
      .map((m: { name: string }) => m.name)
      .filter((name: string) =>
        ["ObservabilityMiddleware", "AuthMiddleware", "AuditMiddleware", "RateLimitMiddleware", "SandboxMiddleware"].includes(name)
      );

    expect(configMiddlewareNames).toHaveLength(0);

    // Cleanup
    rmSync(tmpDir, { recursive: true, force: true });
  });
});
