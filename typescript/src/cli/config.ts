/**
 * mcp-kit config — configuration management for MCP server projects.
 *
 * Usage:
 *   mcp-kit config get <key>         - Get a config value
 *   mcp-kit config set <key> <value> - Set a config value
 *   mcp-kit config list              - List all config values
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { validateDeployConfig, type DeployTarget } from "../config/deploy-validator.js";
import type { McpYamlConfig } from "../yaml-config.js";

// ─── Types ────────────────────────────────────────────────────────────────────

type ConfigValue = string | number | boolean | null;
type ConfigObject = Record<string, unknown>;

// ─── Config file helpers ──────────────────────────────────────────────────────

function findConfigFile(cwd: string): string | null {
  const candidates = ["mcp.yaml", "mcp.yml", "mcp.json"];
  for (const name of candidates) {
    const p = join(cwd, name);
    if (existsSync(p)) return p;
  }
  return null;
}

function loadConfig(filePath: string): ConfigObject {
  const content = readFileSync(filePath, "utf-8");
  if (filePath.endsWith(".json")) {
    return JSON.parse(content) as ConfigObject;
  }
  return (yaml.load(content) as ConfigObject) ?? {};
}

function saveConfig(filePath: string, config: ConfigObject): void {
  if (filePath.endsWith(".json")) {
    writeFileSync(filePath, JSON.stringify(config, null, 2), "utf-8");
  } else {
    writeFileSync(filePath, yaml.dump(config, { indent: 2 }), "utf-8");
  }
}

/** Get nested value by dot-notation key */
function getNestedValue(obj: ConfigObject, key: string): unknown {
  const parts = key.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** Set nested value by dot-notation key */
function setNestedValue(obj: ConfigObject, key: string, value: ConfigValue): void {
  const parts = key.split(".");
  let current: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]!;
    if (current[part] == null || typeof current[part] !== "object") {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]!] = value;
}

/** Parse string value to appropriate type */
function parseValue(value: string): ConfigValue {
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  const num = Number(value);
  if (!isNaN(num) && value.trim() !== "") return num;
  return value;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export function runConfigGet(key: string): void {
  const cwd = process.cwd();
  const configFile = findConfigFile(cwd);

  if (!configFile) {
    console.error("❌ No config file found (mcp.yaml / mcp.json)");
    process.exit(1);
  }

  const config = loadConfig(configFile);
  const value = getNestedValue(config, key);

  if (value === undefined) {
    console.error(`❌ Key "${key}" not found`);
    process.exit(1);
  }

  console.log(typeof value === "object" ? JSON.stringify(value, null, 2) : String(value));
}

export function runConfigSet(key: string, value: string): void {
  const cwd = process.cwd();
  const configFile = findConfigFile(cwd);

  if (!configFile) {
    console.error("❌ No config file found (mcp.yaml / mcp.json)");
    process.exit(1);
  }

  const config = loadConfig(configFile);
  const parsed = parseValue(value);
  setNestedValue(config, key, parsed);
  saveConfig(configFile, config);

  console.log(`✓ Set ${key} = ${String(parsed)}`);
}

export function runConfigList(): void {
  const cwd = process.cwd();
  const configFile = findConfigFile(cwd);

  if (!configFile) {
    console.error("❌ No config file found (mcp.yaml / mcp.json)");
    process.exit(1);
  }

  const config = loadConfig(configFile);
  console.log(`Config file: ${configFile.replace(cwd + "/", "")}\n`);
  console.log(yaml.dump(config, { indent: 2 }));
}

export function runConfigValidate(target: DeployTarget = "docker"): void {
  const cwd = process.cwd();
  const configFile = findConfigFile(cwd);

  if (!configFile) {
    console.error("❌ No config file found (mcp.yaml / mcp.json)");
    process.exit(1);
  }

  const config = loadConfig(configFile) as McpYamlConfig;
  const result = validateDeployConfig(config, target);

  if (result.issues.length === 0) {
    console.log("✓ Configuration is valid for deployment");
    return;
  }

  // Display issues grouped by severity
  for (const issue of result.issues) {
    const icon = issue.level === "error" ? "✖" : issue.level === "warning" ? "⚠" : "ℹ";
    const label = issue.level === "error" ? "ERROR" : issue.level === "warning" ? "WARN" : "INFO";
    const field = issue.field ? ` (${issue.field})` : "";
    console.log(`  ${icon} [${label}] ${issue.message}${field}`);
  }

  console.log(
    `\nSummary: ${result.summary.errors} errors, ${result.summary.warnings} warnings, ${result.summary.info} info`
  );

  if (!result.valid) {
    process.exit(1);
  }
}
