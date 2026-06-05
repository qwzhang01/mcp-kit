/**
 * mcp-kit generate — code generation for common MCP patterns.
 *
 * Usage:
 *   mcp-kit generate tool <name>       - Generate a tool handler
 *   mcp-kit generate resource <name>   - Generate a resource handler
 *   mcp-kit generate middleware <name> - Generate a middleware
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import inquirer from "inquirer";

// ─── Template generators ──────────────────────────────────────────────────────

function toolTemplate(name: string, className: string): string {
  return `import "reflect-metadata";
import { z } from "zod";
import { McpTools, McpTool, McpParam } from "@mcp-kit/core";

/**
 * ${className} — MCP tool handler.
 */
export class ${className} {
  async execute(input: string): Promise<string> {
    // TODO: implement your tool logic here
    return \`${name}: \${input}\`;
  }
}

// Apply decorators
McpTools()(${className});

McpParam(z.string().min(1), { description: "Input for the tool" })(
  ${className}.prototype.execute, undefined, 0
);
McpTool({ description: "Execute ${name} tool", tags: ["${name}"] })(
  ${className}.prototype.execute
);
`;
}

function resourceTemplate(name: string, className: string): string {
  return `import "reflect-metadata";
import { McpTools, McpTool, McpParam } from "@mcp-kit/core";

/**
 * ${className} — MCP resource handler.
 */
export class ${className} {
  async get(id: string): Promise<Record<string, unknown>> {
    // TODO: implement resource retrieval logic
    return { id, type: "${name}", data: {} };
  }

  async list(): Promise<Array<Record<string, unknown>>> {
    // TODO: implement resource listing logic
    return [];
  }
}

// Apply decorators
McpTools()(${className});

McpTool({ description: "Get a ${name} resource by ID", tags: ["${name}", "resource"] })(
  ${className}.prototype.get
);

McpTool({ description: "List all ${name} resources", tags: ["${name}", "resource"] })(
  ${className}.prototype.list
);
`;
}

function middlewareTemplate(name: string, className: string): string {
  return `import type { McpMiddleware, MiddlewareContext, NextFunction } from "@mcp-kit/core";

/**
 * ${className} — MCP middleware.
 *
 * Intercepts tool calls for cross-cutting concerns (auth, logging, etc.)
 */
export class ${className} implements McpMiddleware {
  async execute(ctx: MiddlewareContext, next: NextFunction): Promise<void> {
    // TODO: add pre-processing logic here
    console.log(\`[${name}] before: \${ctx.toolName}\`);

    await next();

    // TODO: add post-processing logic here
    console.log(\`[${name}] after: \${ctx.toolName}\`);
  }
}
`;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Convert kebab-case or snake_case to PascalCase */
function toPascalCase(name: string): string {
  return name
    .replace(/[-_](.)/g, (_, c: string) => (c as string).toUpperCase())
    .replace(/^(.)/, (_, c: string) => (c as string).toUpperCase());
}

/** Determine output directory based on type */
function getOutputDir(type: string): string {
  const cwd = process.cwd();
  const srcDir = join(cwd, "src");
  switch (type) {
    case "tool":
      return join(srcDir, "tools");
    case "resource":
      return join(srcDir, "resources");
    case "middleware":
      return join(srcDir, "middleware");
    default:
      return srcDir;
  }
}

/** Get file suffix based on type */
function getFileSuffix(type: string): string {
  switch (type) {
    case "tool":
      return ".tools.ts";
    case "resource":
      return ".resource.ts";
    case "middleware":
      return ".middleware.ts";
    default:
      return ".ts";
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export async function runGenerate(type: string, name: string): Promise<void> {
  const validTypes = ["tool", "resource", "middleware"];
  if (!validTypes.includes(type)) {
    console.error(`Unknown type "${type}". Valid types: ${validTypes.join(", ")}`);
    process.exit(1);
  }

  const className = toPascalCase(name);
  const outputDir = getOutputDir(type);
  const fileName = `${name}${getFileSuffix(type)}`;
  const filePath = resolve(outputDir, fileName);

  // Generate template content
  let content: string;
  switch (type) {
    case "tool":
      content = toolTemplate(name, className);
      break;
    case "resource":
      content = resourceTemplate(name, className);
      break;
    case "middleware":
      content = middlewareTemplate(name, className);
      break;
    default:
      content = "";
  }

  // Check if file already exists
  if (existsSync(filePath)) {
    const { overwrite } = await inquirer.prompt<{ overwrite: boolean }>([
      {
        type: "confirm",
        name: "overwrite",
        message: `File ${filePath.replace(process.cwd() + "/", "")} already exists. Overwrite?`,
        default: false,
      },
    ]);
    if (!overwrite) {
      console.log("Aborted.");
      return;
    }
  }

  // Create directory if needed
  mkdirSync(outputDir, { recursive: true });

  // Write file
  writeFileSync(filePath, content, "utf-8");

  const relPath = filePath.replace(process.cwd() + "/", "");
  console.log(`✓ Generated ${type}: ${relPath}`);
  console.log(`\nClass name: ${className}`);
  console.log(`\nNext steps:`);
  console.log(`  1. Edit ${relPath} to implement your logic`);
  if (type === "tool" || type === "resource") {
    console.log(`  2. Register in mcp.yaml: tools section`);
    console.log(`     - class: "./dist/${relPath.replace("src/", "").replace(".ts", ".js")}#${className}"`);
  } else if (type === "middleware") {
    console.log(`  2. Register in mcp.yaml: middleware section`);
    console.log(`     - class: "./dist/${relPath.replace("src/", "").replace(".ts", ".js")}#${className}"`);
  }
}
