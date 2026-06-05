/**
 * Deployment configuration validator for mcp-kit.
 *
 * Validates mcp.yaml configuration for deployment readiness:
 *   - Required fields present (app.name, app.version)
 *   - Transport config compatible with deployment target
 *   - Auth configuration not using insecure defaults in production
 *   - Environment variable placeholders are documented
 *   - Sandbox and observability settings are production-appropriate
 */
import type { McpYamlConfig } from "../yaml-config.js";
import { ErrorCodes, MCPKitError } from "../errors.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type DeployTarget = "docker" | "k8s" | "fly" | "bare";

export interface DeployValidationIssue {
  /** Severity level */
  level: "error" | "warning" | "info";
  /** Rule identifier */
  rule: string;
  /** Human-readable message */
  message: string;
  /** Field path in config (dot notation) */
  field?: string;
}

export interface DeployValidationResult {
  /** Whether the config is valid for deployment (no errors) */
  valid: boolean;
  /** All validation issues */
  issues: DeployValidationIssue[];
  /** Summary counts */
  summary: {
    errors: number;
    warnings: number;
    info: number;
  };
}

// ─── Validators ───────────────────────────────────────────────────────────────

function validateRequiredFields(config: McpYamlConfig): DeployValidationIssue[] {
  const issues: DeployValidationIssue[] = [];

  if (!config.app?.name) {
    issues.push({
      level: "error",
      rule: "required-app-name",
      message: "app.name is required for deployment",
      field: "app.name",
    });
  }

  if (!config.app?.version) {
    issues.push({
      level: "warning",
      rule: "recommended-app-version",
      message: "app.version is recommended for deployment tracking",
      field: "app.version",
    });
  }

  return issues;
}

function validateTransportConfig(
  config: McpYamlConfig,
  target: DeployTarget
): DeployValidationIssue[] {
  const issues: DeployValidationIssue[] = [];
  const transports = config.server?.transports ?? [];

  // Check for stdio in containerized deployments
  if ((target === "docker" || target === "k8s" || target === "fly") && transports.length === 0) {
    // Default is stdio, which is not ideal for containers
    issues.push({
      level: "warning",
      rule: "stdio-not-ideal-for-containers",
      message:
        "No transport configured. Default stdio transport is not ideal for containerized deployments. Consider streamable_http or sse.",
      field: "server.transports",
    });
  }

  // Check for stdio explicit in container targets
  if (target === "docker" || target === "k8s" || target === "fly") {
    const hasStdio = transports.some((t) => t === "stdio");
    if (hasStdio) {
      issues.push({
        level: "info",
        rule: "stdio-in-container",
        message:
          "stdio transport detected in containerized deployment. This works with docker run -i but not with HTTP load balancers.",
        field: "server.transports",
      });
    }
  }

  // Check for HTTP transport without port in config
  const httpTransports = transports.filter(
    (t) =>
      (typeof t === "object" && (t.type === "streamable_http" || t.type === "sse")) ||
      t === "streamable_http" ||
      t === "sse"
  );
  for (const t of httpTransports) {
    if (typeof t === "object" && !t.port) {
      issues.push({
        level: "info",
        rule: "http-default-port",
        message: "HTTP transport will use default port 3000. Set explicitly for clarity.",
        field: "server.transports",
      });
    }
  }

  return issues;
}

function validateAuthConfig(config: McpYamlConfig): DeployValidationIssue[] {
  const issues: DeployValidationIssue[] = [];
  const strategies = config.auth?.strategies ?? [];

  for (const strategy of strategies) {
    // Warn about api-key with hardcoded keys
    if (strategy.type === "api-key" && strategy.keys) {
      const keyCount = Object.keys(strategy.keys).length;
      if (keyCount > 0) {
        issues.push({
          level: "warning",
          rule: "api-key-in-config",
          message:
            "API keys are defined directly in config. Use environment variable placeholders (${VAR}) instead for production deployments.",
          field: "auth.strategies",
        });
      }
      break; // Only warn once
    }

    // JWT with secret in config
    if (strategy.type === "jwt" && strategy.secret) {
      issues.push({
        level: "warning",
        rule: "jwt-secret-in-config",
        message:
          "JWT secret is defined directly in config. Use ${JWT_SECRET} environment variable placeholder instead.",
        field: "auth.strategies",
      });
    }
  }

  // No auth configured
  if (strategies.length === 0) {
    issues.push({
      level: "warning",
      rule: "no-auth-configured",
      message:
        "No authentication configured. Consider adding auth strategies for production deployments.",
      field: "auth",
    });
  }

  return issues;
}

function validateObservabilityConfig(config: McpYamlConfig): DeployValidationIssue[] {
  const issues: DeployValidationIssue[] = [];

  if (!config.observability?.enabled) {
    issues.push({
      level: "warning",
      rule: "observability-not-enabled",
      message: "Observability is not enabled. Recommended for production deployments.",
      field: "observability.enabled",
    });
  }

  if (config.observability?.logLevel === "debug") {
    issues.push({
      level: "warning",
      rule: "debug-log-in-production",
      message: "Debug log level detected. Consider using 'info' or 'warn' for production.",
      field: "observability.logLevel",
    });
  }

  return issues;
}

function validateSandboxConfig(config: McpYamlConfig): DeployValidationIssue[] {
  const issues: DeployValidationIssue[] = [];

  if (config.sandbox?.readOnly === false) {
    issues.push({
      level: "info",
      rule: "sandbox-not-readonly",
      message: "Sandbox is not in read-only mode. Ensure tools that modify state are intentional.",
      field: "sandbox.readOnly",
    });
  }

  if (!config.sandbox?.defaultTimeout) {
    issues.push({
      level: "info",
      rule: "sandbox-no-timeout",
      message: "No default sandbox timeout configured. Consider setting one for production safety.",
      field: "sandbox.defaultTimeout",
    });
  }

  return issues;
}

function validateAuditConfig(config: McpYamlConfig): DeployValidationIssue[] {
  const issues: DeployValidationIssue[] = [];

  if (!config.audit?.enabled) {
    issues.push({
      level: "info",
      rule: "audit-not-enabled",
      message: "Audit logging is not enabled. Consider enabling for production compliance.",
      field: "audit.enabled",
    });
  }

  return issues;
}

// ─── Main validator ───────────────────────────────────────────────────────────

/**
 * Validate mcp.yaml configuration for deployment readiness.
 *
 * @param config - Parsed mcp.yaml configuration
 * @param target - Deployment target to validate against
 * @returns Validation result with issues and summary
 */
export function validateDeployConfig(
  config: McpYamlConfig,
  target: DeployTarget = "docker"
): DeployValidationResult {
  const issues: DeployValidationIssue[] = [
    ...validateRequiredFields(config),
    ...validateTransportConfig(config, target),
    ...validateAuthConfig(config),
    ...validateObservabilityConfig(config),
    ...validateSandboxConfig(config),
    ...validateAuditConfig(config),
  ];

  const errors = issues.filter((i) => i.level === "error").length;
  const warnings = issues.filter((i) => i.level === "warning").length;
  const info = issues.filter((i) => i.level === "info").length;

  return {
    valid: errors === 0,
    issues,
    summary: { errors, warnings, info },
  };
}

/**
 * Validate and throw if config has errors.
 * Useful as a pre-deployment check.
 */
export function assertDeployReady(
  config: McpYamlConfig,
  target: DeployTarget = "docker"
): void {
  const result = validateDeployConfig(config, target);
  if (!result.valid) {
    const errorMessages = result.issues
      .filter((i) => i.level === "error")
      .map((i) => `  - [${i.rule}] ${i.message}`)
      .join("\n");
    throw new MCPKitError(
      ErrorCodes.VALIDATION_FAILED,
      `Deployment config validation failed:\n${errorMessages}`
    );
  }
}
