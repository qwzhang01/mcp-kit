/**
 * Complete mcp.yaml configuration schema and loader.
 *
 * Supports:
 *   app:
 *     name: my-service
 *     version: "1.0.0"
 *   server:
 *     transports:
 *       - stdio
 *   tools:
 *     - class: "./src/tools/order.tools.js#OrderTools"
 *     - function: "./src/tools/echo.tool.js#echo"
 *   middleware:
 *     - class: "./src/middleware/audit.middleware.js#AuditMiddleware"
 *   container:
 *     - class: "./src/repositories/order.repository.js#OrderRepository"
 *   auth:
 *     strategies:
 *       - type: api-key
 *         keys: { "key1": { id: "user1", roles: ["admin"] } }
 *   rateLimit:
 *     global:
 *       perMinute: 1000
 *   sandbox:
 *     defaultTimeout: "30s"
 *     readOnly: false
 *   observability:
 *     enabled: true
 *     logLevel: info
 *   audit:
 *     enabled: true
 *     sinks:
 *       - type: console
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { ErrorCodes, MCPKitError } from "./errors.js";

// ─── Config schema types ──────────────────────────────────────────────────────

export interface McpYamlAppConfig {
  name?: string;
  version?: string;
}

export interface McpYamlServerConfig {
  transports?: TransportConfigShorthand[];
}

// ─── Transport config shorthand types ────────────────────────────────────────

/**
 * Transport config shorthand: either a simple string like "stdio"
 * or a structured object with options.
 */
export type TransportConfigShorthand =
  | "stdio"
  | "streamable_http"
  | "sse"
  | McpYamlStreamableHttpTransportConfig
  | McpYamlSseTransportConfig;

export interface McpYamlCorsConfig {
  origins?: string[];
  methods?: string[];
  allowedHeaders?: string[];
  exposedHeaders?: string[];
  credentials?: boolean;
  maxAge?: number;
}

export interface McpYamlStreamableHttpTransportConfig {
  type: "streamable_http";
  /** Port to listen on (default: 3000) */
  port?: number;
  /** Host to bind to (default: "0.0.0.0") */
  host?: string;
  /** MCP endpoint path (default: "/mcp") */
  path?: string;
  /** CORS configuration */
  cors?: McpYamlCorsConfig;
  /** Max request body size in bytes (default: 1MB) */
  maxBodyBytes?: number;
  /** Enable gzip compression (default: true) */
  gzip?: boolean;
  /** Session mode: "stateful" or "stateless" (default) */
  sessionIdGenerator?: "stateful" | "stateless";
}

export interface McpYamlSseTransportConfig {
  type: "sse";
  /** Port to listen on (default: 3000) */
  port?: number;
  /** Host to bind to (default: "0.0.0.0") */
  host?: string;
  /** SSE connection path (default: "/sse") */
  ssePath?: string;
  /** Message posting path (default: "/messages") */
  messagePath?: string;
  /** CORS configuration */
  cors?: McpYamlCorsConfig;
}

/**
 * Resolved transport config after shorthand normalization.
 * Always structured — strings are converted to objects.
 */
export type ResolvedTransportConfig =
  | { type: "stdio" }
  | McpYamlStreamableHttpTransportConfig
  | McpYamlSseTransportConfig;

/**
 * Resolve transport config shorthand to structured config.
 * Converts simple strings like "stdio" to { type: "stdio" }.
 */
export function resolveTransportConfigs(
  transports?: TransportConfigShorthand[]
): ResolvedTransportConfig[] {
  if (!transports || transports.length === 0) {
    return [{ type: "stdio" }]; // Default to stdio
  }

  return transports.map((t) => {
    if (typeof t === "string") {
      switch (t) {
        case "stdio":
          return { type: "stdio" as const };
        case "streamable_http":
          return { type: "streamable_http" as const };
        case "sse":
          return { type: "sse" as const };
        default:
          throw new MCPKitError(
            ErrorCodes.MODULE_PATH_INVALID,
            `Unknown transport type: "${t}". Valid types: stdio, streamable_http, sse`
          );
      }
    }
    return t;
  });
}

export interface McpYamlToolEntry {
  /** Module path + export name: "./path/to/module.js#ExportName" */
  class?: string;
  /** Module path + export name: "./path/to/module.js#exportFn" */
  function?: string;
}

export interface McpYamlMiddlewareEntry {
  /** Module path + export name: "./path/to/middleware.js#MiddlewareClass" */
  class: string;
}

export interface McpYamlContainerEntry {
  /** Module path + export name: "./path/to/component.js#ComponentClass" */
  class: string;
}

// ─── Module 5: Auth config ────────────────────────────────────────────────────

export interface McpYamlAuthStrategyConfig {
  type: "api-key" | "jwt" | "oauth2" | "custom";
  /** For api-key: map of key -> principal */
  keys?: Record<string, { id: string; roles?: string[]; tenantId?: string }>;
  /** For jwt: JWKS URI or secret */
  jwksUri?: string;
  secret?: string;
  /** For oauth2: issuer URL */
  issuer?: string;
  audience?: string;
  jwksCacheTtl?: string;
  requiredClaims?: string[];
  /** For custom: module path */
  class?: string;
}

export interface McpYamlAuthConfig {
  strategies?: McpYamlAuthStrategyConfig[];
  /** Default: deny (whitelist mode) */
  defaultPolicy?: "allow" | "deny";
}

// ─── Module 6: Rate limit config ─────────────────────────────────────────────

export interface McpYamlRateLimitConfig {
  /** Global rate limit */
  global?: { perMinute?: number; perHour?: number; algorithm?: string };
  /** Per-user rate limit */
  user?: { perMinute?: number; perHour?: number };
  /** Per-tenant rate limit */
  tenant?: { perMinute?: number; perHour?: number; perDay?: number };
  /** Redis connection for distributed rate limiting */
  redis?: { url?: string; keyPrefix?: string };
}

// ─── Module 8: Audit config ───────────────────────────────────────────────────

export interface McpYamlAuditSinkConfig {
  type: "console" | "file" | "loki" | "kafka" | "custom";
  /** For file sink */
  path?: string;
  /** For loki sink */
  url?: string;
  /** For kafka sink */
  brokers?: string[];
  topic?: string;
  /** For custom sink */
  class?: string;
}

export interface McpYamlAuditConfig {
  enabled?: boolean;
  sinks?: McpYamlAuditSinkConfig[];
  /** Sensitive field patterns to mask */
  sensitiveFields?: string[];
  /** Sampling rate (0.0 - 1.0) */
  samplingRate?: number;
  /** Enable Merkle hash chain */
  enableHashChain?: boolean;
  /** Include result in audit log */
  includeResult?: boolean;
}

// ─── Module 9: Observability config ──────────────────────────────────────────

export interface McpYamlObservabilityConfig {
  enabled?: boolean;
  /** Log level: debug | info | warn | error */
  logLevel?: "debug" | "info" | "warn" | "error";
  /** Trace sampling rate (0.0 - 1.0) */
  traceSamplingRate?: number;
  /** Metrics export endpoint (Prometheus push gateway) */
  metricsEndpoint?: string;
  /** Jaeger/OTLP trace export endpoint */
  traceEndpoint?: string;
}

// ─── Module 10: Sandbox config ────────────────────────────────────────────────

export interface McpYamlSandboxConfig {
  /** Default timeout for all tools (e.g., "30s") */
  defaultTimeout?: string;
  /** Global max concurrent calls */
  globalMaxConcurrency?: number;
  /** Read-only mode */
  readOnly?: boolean;
  /** Max input size in bytes */
  maxInputBytes?: number;
  /** Max output size in bytes */
  maxOutputBytes?: number;
}

// ─── Root config ──────────────────────────────────────────────────────────────

export interface McpYamlConfig {
  app?: McpYamlAppConfig;
  server?: McpYamlServerConfig;
  tools?: McpYamlToolEntry[];
  middleware?: McpYamlMiddlewareEntry[];
  container?: McpYamlContainerEntry[];
  /** Module 5: Authentication & Authorization */
  auth?: McpYamlAuthConfig;
  /** Module 6: Rate Limiting & Quota */
  rateLimit?: McpYamlRateLimitConfig;
  /** Module 8: Audit & Compliance */
  audit?: McpYamlAuditConfig;
  /** Module 9: Observability */
  observability?: McpYamlObservabilityConfig;
  /** Module 10: Sandbox & Safety */
  sandbox?: McpYamlSandboxConfig;
}

// ─── Module loader ────────────────────────────────────────────────────────────

/**
 * Parse a module specifier in the format "./path/to/module.js#ExportName".
 * Returns { modulePath, exportName }.
 */
function parseSpecifier(specifier: string): { modulePath: string; exportName: string } {
  const hashIdx = specifier.lastIndexOf("#");
  if (hashIdx === -1) {
    throw new MCPKitError(
      ErrorCodes.MODULE_PATH_INVALID,
      `Invalid module specifier "${specifier}": missing "#ExportName" suffix. ` +
        `Expected format: "./path/to/module.js#ExportName"`
    );
  }
  const modulePath = specifier.slice(0, hashIdx);
  const exportName = specifier.slice(hashIdx + 1);

  if (!modulePath || !exportName) {
    throw new MCPKitError(
      ErrorCodes.MODULE_PATH_INVALID,
      `Invalid module specifier "${specifier}": both module path and export name must be non-empty`
    );
  }

  return { modulePath, exportName };
}

/**
 * Dynamically import a module and return the named export.
 * Supports both relative paths (resolved from cwd) and absolute paths.
 *
 * @param specifier - Format: "./path/to/module.js#ExportName"
 * @param basePath  - Base directory for resolving relative paths (default: process.cwd())
 */
export async function loadModuleExport(
  specifier: string,
  basePath: string = process.cwd()
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
): Promise<Function> {
  const { modulePath, exportName } = parseSpecifier(specifier);

  // Resolve absolute path
  const absolutePath = resolve(basePath, modulePath);
  const fileUrl = pathToFileURL(absolutePath).href;

  // Dynamic import
  let mod: Record<string, unknown>;
  try {
    mod = (await import(fileUrl)) as Record<string, unknown>;
  } catch (err) {
    throw new MCPKitError(
      ErrorCodes.MODULE_PATH_INVALID,
      `Failed to load module "${modulePath}": ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined }
    );
  }

  // Get named export
  const exported = mod[exportName];
  if (exported === undefined) {
    throw new MCPKitError(
      ErrorCodes.EXPORT_NOT_FOUND,
      `Export "${exportName}" not found in module "${modulePath}". ` +
        `Available exports: ${Object.keys(mod).join(", ")}`
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return exported as Function;
}
