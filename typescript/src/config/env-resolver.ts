/**
 * Environment variable placeholder resolution for mcp.yaml.
 *
 * Supports:
 *   ${VAR}          - Required, throws if not set
 *   ${VAR:default}  - Optional, uses default when VAR is not set
 *
 * Recursively walks the parsed YAML config object and replaces
 * all placeholder strings in string values.
 */
import { ErrorCodes, MCPKitError } from "../errors.js";

// ─── Placeholder regex ────────────────────────────────────────────────────────

/**
 * Matches ${VAR} or ${VAR:default} patterns.
 * - Group 1: variable name
 * - Group 2: default value (optional, includes the colon)
 */
const PLACEHOLDER_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::([^}]*))?\}/g;

// ─── resolveString ────────────────────────────────────────────────────────────

/**
 * Replace all ${VAR} / ${VAR:default} placeholders in a single string.
 *
 * - If the entire string is a single placeholder, the value retains its
 *   original type (e.g. a number from env is returned as number).
 * - If placeholders are embedded in a larger string, the result is always a string.
 */
function resolveString(value: string): string | number | boolean {
  // Check if the entire string is a single placeholder
  const singleMatch = /^\$\{([A-Za-z_][A-Za-z0-9_]*)(?::([^}]*))?\}$/.exec(value);

  if (singleMatch) {
    const varName = singleMatch[1];
    const hasDefault = singleMatch[2] !== undefined;
    const defaultValue = singleMatch[2];

    const envValue = process.env[varName];
    if (envValue !== undefined) {
      return tryCoerce(envValue);
    }
    if (hasDefault) {
      return tryCoerce(defaultValue);
    }
    throw new MCPKitError(
      ErrorCodes.ENV_VAR_REQUIRED,
      `Required environment variable ${varName} is not set`
    );
  }

  // Multiple or embedded placeholders — always returns string
  let result = value;
  let match: RegExpExecArray | null;
  const re = new RegExp(PLACEHOLDER_RE.source, "g");

  // Collect all matches to check for missing required vars
  const matches: Array<{ varName: string; hasDefault: boolean; defaultValue: string; fullMatch: string }> = [];
  re.lastIndex = 0;
  while ((match = re.exec(value)) !== null) {
    matches.push({
      varName: match[1],
      hasDefault: match[2] !== undefined,
      defaultValue: match[2] ?? "",
      fullMatch: match[0],
    });
  }

  // Resolve each placeholder
  for (const m of matches) {
    const envValue = process.env[m.varName];
    if (envValue !== undefined) {
      result = result.replace(m.fullMatch, envValue);
    } else if (m.hasDefault) {
      result = result.replace(m.fullMatch, m.defaultValue);
    } else {
      throw new MCPKitError(
        ErrorCodes.ENV_VAR_REQUIRED as unknown as import("../errors.js").ErrorCode,
        `Required environment variable ${m.varName} is not set`
      );
    }
  }

  return result;
}

// ─── tryCoerce ────────────────────────────────────────────────────────────────

/**
 * Try to coerce a string to a primitive type (number, boolean).
 * Returns the original string if coercion is not possible.
 */
function tryCoerce(value: string): string | number | boolean {
  // Boolean
  if (value === "true") return true;
  if (value === "false") return false;

  // Number (integer or float)
  if (/^-?\d+$/.test(value)) return parseInt(value, 10);
  if (/^-?\d+\.\d+$/.test(value)) return parseFloat(value);

  return value;
}

// ─── resolveEnvPlaceholders ───────────────────────────────────────────────────

/**
 * Recursively resolve ${VAR} and ${VAR:default} placeholders in a config object.
 *
 * Walks the entire config tree and replaces placeholder strings with
 * environment variable values or defaults.
 *
 * @throws MCPKitError with code MCPKIT-CFG-005 if a required env var is missing
 */
export function resolveEnvPlaceholders(config: unknown): unknown {
  if (typeof config === "string") {
    return resolveString(config);
  }

  if (Array.isArray(config)) {
    return config.map((item) => resolveEnvPlaceholders(item));
  }

  if (config !== null && typeof config === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(config)) {
      result[key] = resolveEnvPlaceholders(value);
    }
    return result;
  }

  // Numbers, booleans, null — return as-is
  return config;
}
