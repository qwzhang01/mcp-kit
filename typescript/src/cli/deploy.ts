/**
 * mcp-kit deploy — generate deployment configuration files.
 *
 * Usage:
 *   mcp-kit deploy docker           - Generate Dockerfile + .dockerignore
 *   mcp-kit deploy docker-compose   - Generate docker-compose.yaml
 *   mcp-kit deploy k8s              - Generate Kubernetes manifests
 *   mcp-kit deploy fly              - Generate fly.toml
 *   mcp-kit deploy all              - Generate all deployment files
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import inquirer from "inquirer";
import yaml from "js-yaml";
import {
  type DeployTarget,
  type DeployTemplateOptions,
  generateDeployFiles,
} from "./deploy-templates.js";
import type { McpYamlConfig } from "../yaml-config.js";

// ─── Constants ────────────────────────────────────────────────────────────────

const VALID_TARGETS: DeployTarget[] = ["docker", "docker-compose", "k8s", "fly"];
const CONFIG_FILE = "mcp.yaml";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function loadConfig(configPath?: string): { config: McpYamlConfig; basePath: string } {
  const path = configPath ?? findConfigFile();
  if (!path || !existsSync(path)) {
    console.error(`Config file not found. Create a ${CONFIG_FILE} first.`);
    process.exit(1);
  }

  const raw = readFileSync(path, "utf-8");
  const config = yaml.load(raw) as McpYamlConfig;
  return { config, basePath: dirname(resolve(path)) };
}

function findConfigFile(): string | undefined {
  const cwd = process.cwd();
  const candidates = [join(cwd, CONFIG_FILE), join(cwd, "config", CONFIG_FILE)];
  return candidates.find((p) => existsSync(p));
}

function resolveTargets(target: string): DeployTarget[] {
  if (target === "all") {
    return [...VALID_TARGETS];
  }
  if (VALID_TARGETS.includes(target as DeployTarget)) {
    return [target as DeployTarget];
  }
  return [];
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export async function runDeploy(
  target: string,
  options: {
    config?: string;
    nodeVersion?: string;
    port?: number;
    output?: string;
    force?: boolean;
  }
): Promise<void> {
  const targets = resolveTargets(target);
  if (targets.length === 0) {
    console.error(
      `Unknown deploy target "${target}". Valid targets: ${VALID_TARGETS.join(", ")}, all`
    );
    process.exit(1);
  }

  // Load config
  const { config } = loadConfig(options.config);
  const appName = config?.app?.name ?? "mcp-service";
  const appVersion = config?.app?.version ?? "0.1.0";

  const opts: DeployTemplateOptions = {
    appName,
    appVersion,
    config,
    nodeVersion: options.nodeVersion,
    port: options.port,
  };

  // Generate files
  const files = generateDeployFiles(targets, opts);
  if (files.length === 0) {
    console.log("No files generated.");
    return;
  }

  const outputDir = options.output ?? process.cwd();

  // Write files
  for (const file of files) {
    const filePath = resolve(outputDir, file.path);

    // Check if file exists
    if (existsSync(filePath) && !options.force) {
      const { overwrite } = await inquirer.prompt<{ overwrite: boolean }>([
        {
          type: "confirm",
          name: "overwrite",
          message: `File ${file.path} already exists. Overwrite?`,
          default: false,
        },
      ]);
      if (!overwrite) {
        console.log(`  Skipped: ${file.path}`);
        continue;
      }
    }

    // Ensure directory exists
    mkdirSync(dirname(filePath), { recursive: true });

    // Write file
    writeFileSync(filePath, file.content, "utf-8");
    console.log(`  ✓ Generated: ${file.path}`);
  }

  console.log(`\nDeploy files generated for: ${targets.join(", ")}`);
  console.log("\nNext steps:");
  console.log("  1. Review generated files and adjust as needed");
  console.log("  2. Set environment variables in .env or deployment config");
  console.log("  3. Deploy with your chosen platform");
}
