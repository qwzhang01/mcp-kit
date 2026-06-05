/**
 * mcp-kit CLI entry point.
 *
 * Commands:
 *   mcp-kit init                    - Scaffold a new MCP server project
 *   mcp-kit generate <type> <name>  - Generate boilerplate code
 *   mcp-kit add <package>           - Add a dependency
 *   mcp-kit config <action>         - Manage project configuration
 *   mcp-kit dev                     - Start development server with file watching
 *   mcp-kit build                   - Build project for production
 */
import { Command } from "commander";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runInit } from "./init.js";
import { runDev } from "./dev.js";
import { runGenerate } from "./generate.js";
import { runBuild } from "./build.js";
import { runAdd } from "./add.js";
import { runConfigGet, runConfigSet, runConfigList, runConfigValidate } from "./config.js";
import { runTemplatesList, runTemplatesValidate } from "./templates.cmd.js";
import { runDeploy } from "./deploy.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Read version from package.json
function getVersion(): string {
  try {
    // In dist/cli/, package.json is two levels up
    const pkgPath = join(__dirname, "../../package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { version: string };
    return pkg.version;
  } catch {
    return "0.0.0";
  }
}

const program = new Command();

program
  .name("mcp-kit")
  .description("CLI toolkit for building MCP servers with @mcp-kit/core")
  .version(getVersion(), "-v, --version", "Output the current version");

// ─── init command ─────────────────────────────────────────────────────────────

program
  .command("init")
  .description("Scaffold a new MCP server project in the current directory")
  .option("-n, --name <name>", "Project name (defaults to directory name)")
  .option("-t, --template <template>", "Project template to use (default: typescript)", "typescript")
  .action(async (options: { name?: string; template?: string }) => {
    await runInit(options.name, options.template);
  });

// ─── generate command ─────────────────────────────────────────────────────────

program
  .command("generate <type> <name>")
  .alias("g")
  .description("Generate boilerplate code for common MCP patterns")
  .addHelpText("after", `
Types:
  tool        Generate a tool handler (e.g. mcp-kit generate tool my-tool)
  resource    Generate a resource handler (e.g. mcp-kit generate resource my-resource)
  middleware  Generate a middleware (e.g. mcp-kit generate middleware auth)
`)
  .action(async (type: string, name: string) => {
    await runGenerate(type, name);
  });

// ─── add command ──────────────────────────────────────────────────────────────

program
  .command("add <package>")
  .description("Add a dependency to the project")
  .option("-D, --dev", "Add as a dev dependency")
  .action(async (pkg: string, options: { dev?: boolean }) => {
    await runAdd(pkg, options);
  });

// ─── config command ───────────────────────────────────────────────────────────

const configCmd = program
  .command("config")
  .description("Manage project configuration (mcp.yaml)");

configCmd
  .command("get <key>")
  .description("Get a configuration value (supports dot notation, e.g. server.port)")
  .action((key: string) => {
    runConfigGet(key);
  });

configCmd
  .command("set <key> <value>")
  .description("Set a configuration value (supports dot notation, e.g. server.port 3000)")
  .action((key: string, value: string) => {
    runConfigSet(key, value);
  });

configCmd
  .command("list")
  .description("List all configuration values")
  .action(() => {
    runConfigList();
  });

configCmd
  .command("validate")
  .description("Validate configuration for deployment readiness")
  .option("-t, --target <target>", "Deployment target (docker, k8s, fly, bare)", "docker")
  .action((options: { target: string }) => {
    runConfigValidate(options.target as "docker" | "k8s" | "fly" | "bare");
  });

// ─── dev command ──────────────────────────────────────────────────────────────

program
  .command("dev [entry]")
  .description(
    "Start development server with file watching (default entry: src/index.ts)"
  )
  .action(async (entry?: string) => {
    await runDev(entry ?? "src/index.ts");
  });

// ─── templates command ────────────────────────────────────────────────────────

const templatesCmd = program
  .command("templates")
  .description("Manage project templates");

templatesCmd
  .command("list")
  .description("List all available project templates")
  .action(() => {
    runTemplatesList();
  });

templatesCmd
  .command("validate <id>")
  .description("Validate a template by ID")
  .action((id: string) => {
    runTemplatesValidate(id);
  });

// ─── build command ────────────────────────────────────────────────────────────

program
  .command("build")
  .description("Build project for production")
  .option("-w, --watch", "Watch mode: rebuild on file changes")
  .action(async (options: { watch?: boolean }) => {
    await runBuild(options);
  });

// ─── deploy command ──────────────────────────────────────────────────────────

program
  .command("deploy <target>")
  .description("Generate deployment configuration files")
  .addHelpText("after", `
Targets:
  docker           Generate Dockerfile + .dockerignore
  docker-compose   Generate docker-compose.yaml
  k8s              Generate Kubernetes manifests (deployment, service, configmap)
  fly              Generate fly.toml for Fly.io
  all              Generate all deployment files
`)
  .option("-c, --config <path>", "Path to mcp.yaml config file")
  .option("--node-version <version>", "Node.js version for Docker base image (default: 22)")
  .option("-p, --port <port>", "Container port (default: 3000)", parseInt)
  .option("-o, --output <dir>", "Output directory (default: current directory)")
  .option("-f, --force", "Overwrite existing files without prompting")
  .action(async (target: string, options: {
    config?: string;
    nodeVersion?: string;
    port?: number;
    output?: string;
    force?: boolean;
  }) => {
    await runDeploy(target, options);
  });

program.parse(process.argv);
