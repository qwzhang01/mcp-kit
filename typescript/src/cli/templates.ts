/**
 * Template registry — manages project templates for mcp-kit init.
 *
 * Templates define the files and structure for new MCP server projects.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TemplateFile {
  /** Relative path within the project (e.g. "src/index.ts") */
  path: string;
  /** File content (may use {{name}} placeholders) */
  content: string;
}

export interface TemplateMetadata {
  /** Template identifier */
  id: string;
  /** Human-readable name */
  name: string;
  /** Short description */
  description: string;
  /** Use cases */
  tags: string[];
  /** Minimum mcp-kit version */
  minVersion?: string;
}

export interface Template {
  metadata: TemplateMetadata;
  /** Generate files given project name */
  generate(projectName: string): TemplateFile[];
}

// ─── Template: typescript (basic) ────────────────────────────────────────────

const typescriptTemplate: Template = {
  metadata: {
    id: "typescript",
    name: "TypeScript (Basic)",
    description: "Minimal MCP server with a hello-world tool. Best for getting started.",
    tags: ["basic", "typescript", "starter"],
  },
  generate(name: string): TemplateFile[] {
    return [
      {
        path: "package.json",
        content: JSON.stringify(
          {
            name,
            version: "0.1.0",
            description: "MCP server built with @mcp-kit/core",
            type: "module",
            main: "./dist/index.js",
            scripts: {
              build: "tsc",
              start: "node dist/index.js",
              dev: "mcp-kit dev",
              test: "vitest run",
            },
            dependencies: {
              "@mcp-kit/core": "^0.1.0",
              "reflect-metadata": "^0.2.2",
              zod: "^3.24.0",
            },
            devDependencies: {
              "@types/node": "^22.0.0",
              tsx: "^4.19.0",
              typescript: "^5.8.3",
              vitest: "^3.1.0",
            },
          },
          null,
          2
        ),
      },
      {
        path: "tsconfig.json",
        content: JSON.stringify(
          {
            compilerOptions: {
              target: "ES2022",
              module: "NodeNext",
              moduleResolution: "NodeNext",
              outDir: "./dist",
              rootDir: "./src",
              strict: true,
              esModuleInterop: true,
              experimentalDecorators: true,
              emitDecoratorMetadata: true,
              declaration: true,
              declarationMap: true,
              sourceMap: true,
            },
            include: ["src/**/*"],
            exclude: ["node_modules", "dist"],
          },
          null,
          2
        ),
      },
      {
        path: "mcp.yaml",
        content: `app:
  name: ${name}
  version: "0.1.0"

server:
  transports:
    - stdio

tools:
  - class: "./dist/tools/hello.tools.js#HelloTools"
`,
      },
      {
        path: "src/index.ts",
        content: `import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { HelloTools } from "./tools/hello.tools.js";

const app = new McpApplication("${name}");
app.registerTools(HelloTools);

await app.run();
`,
      },
      {
        path: "src/tools/hello.tools.ts",
        content: `import "reflect-metadata";
import { z } from "zod";
import { McpTools, McpTool, McpParam } from "@mcp-kit/core";

/**
 * HelloTools — example MCP tool class.
 *
 * Add your tools here as methods decorated with @McpTool.
 */
export class HelloTools {
  async echo(message: string): Promise<string> {
    return \`echo: \${message}\`;
  }

  async greet(name: string): Promise<string> {
    return \`Hello, \${name}! Welcome to mcp-kit.\`;
  }
}

// Apply decorators manually (bundler-compatible)
McpTools()(HelloTools);

McpParam(z.string().min(1), { description: "Message to echo" })(
  HelloTools.prototype.echo, undefined, 0
);
McpTool({ description: "Echo a message back", tags: ["hello"] })(
  HelloTools.prototype.echo
);

McpParam(z.string().min(1), { description: "Your name" })(
  HelloTools.prototype.greet, undefined, 0
);
McpTool({ description: "Greet someone by name", tags: ["hello"] })(
  HelloTools.prototype.greet
);
`,
      },
      {
        path: ".gitignore",
        content: `node_modules/
dist/
*.js.map
.env
.env.local
`,
      },
    ];
  },
};

// ─── Template: typescript-with-middleware ─────────────────────────────────────

const typescriptMiddlewareTemplate: Template = {
  metadata: {
    id: "typescript-middleware",
    name: "TypeScript (with Middleware)",
    description: "MCP server with logging and validation middleware pre-configured.",
    tags: ["middleware", "typescript", "logging"],
  },
  generate(name: string): TemplateFile[] {
    const base = typescriptTemplate.generate(name);
    // Extend base with middleware files
    return [
      ...base,
      {
        path: "src/middleware/logging.middleware.ts",
        content: `import type { McpMiddleware, MiddlewareContext, NextFunction } from "@mcp-kit/core";

/**
 * LoggingMiddleware — logs all tool invocations with timing.
 */
export class LoggingMiddleware implements McpMiddleware {
  async execute(ctx: MiddlewareContext, next: NextFunction): Promise<void> {
    const start = Date.now();
    console.log(\`[LOG] → \${ctx.toolName}\`, ctx.args);

    await next();

    const ms = Date.now() - start;
    console.log(\`[LOG] ← \${ctx.toolName} (\${ms}ms)\`);
  }
}
`,
      },
    ];
  },
};

// ─── Template: typescript-fullstack ──────────────────────────────────────────

const typescriptFullstackTemplate: Template = {
  metadata: {
    id: "typescript-fullstack",
    name: "TypeScript (Full-Stack)",
    description:
      "Production-ready MCP server with middleware, IoC container, config, and tests pre-wired.",
    tags: ["fullstack", "typescript", "middleware", "ioc", "production"],
  },
  generate(name: string): TemplateFile[] {
    return [
      {
        path: "package.json",
        content: JSON.stringify(
          {
            name,
            version: "0.1.0",
            description: "Production MCP server built with @mcp-kit/core",
            type: "module",
            main: "./dist/index.js",
            scripts: {
              build: "tsup",
              start: "node dist/index.js",
              dev: "mcp-kit dev",
              test: "vitest run",
              "test:watch": "vitest",
              lint: "tsc --noEmit",
            },
            dependencies: {
              "@mcp-kit/core": "^0.1.0",
              "reflect-metadata": "^0.2.2",
              zod: "^3.24.0",
            },
            devDependencies: {
              "@types/node": "^22.0.0",
              tsup: "^8.0.0",
              tsx: "^4.19.0",
              typescript: "^5.8.3",
              vitest: "^3.1.0",
            },
          },
          null,
          2
        ),
      },
      {
        path: "tsconfig.json",
        content: JSON.stringify(
          {
            compilerOptions: {
              target: "ES2022",
              module: "NodeNext",
              moduleResolution: "NodeNext",
              outDir: "./dist",
              rootDir: "./src",
              strict: true,
              esModuleInterop: true,
              experimentalDecorators: true,
              emitDecoratorMetadata: true,
              declaration: true,
              declarationMap: true,
              sourceMap: true,
            },
            include: ["src/**/*"],
            exclude: ["node_modules", "dist"],
          },
          null,
          2
        ),
      },
      {
        path: "tsup.config.ts",
        content: `import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  dts: true,
});
`,
      },
      {
        path: "mcp.yaml",
        content: `app:
  name: ${name}
  version: "0.1.0"

server:
  transports:
    - stdio

container:
  - class: "./dist/repositories/example.repository.js#ExampleRepository"

middleware:
  - class: "./dist/middleware/logging.middleware.js#LoggingMiddleware"

tools:
  - class: "./dist/tools/example.tools.js#ExampleTools"
`,
      },
      {
        path: "src/index.ts",
        content: `import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = join(__dirname, "../mcp.yaml");

const app = await McpApplication.fromConfig(configPath);

app.onReady(() => {
  console.error(\`[${name}] Server ready\`);
});

app.onShutdown(() => {
  console.error(\`[${name}] Server shutting down\`);
});

await app.run();
`,
      },
      {
        path: "src/repositories/example.repository.ts",
        content: `import { Component } from "@mcp-kit/core";

/**
 * ExampleRepository — data access layer.
 *
 * Register in mcp.yaml under the "container" section so it can be
 * injected into tool classes via @McpInject.
 */
@Component()
export class ExampleRepository {
  private readonly store = new Map<string, Record<string, unknown>>();

  async findById(id: string): Promise<Record<string, unknown> | null> {
    return this.store.get(id) ?? null;
  }

  async findAll(): Promise<Array<Record<string, unknown>>> {
    return Array.from(this.store.values());
  }

  async save(id: string, data: Record<string, unknown>): Promise<void> {
    this.store.set(id, { id, ...data });
  }

  async delete(id: string): Promise<boolean> {
    return this.store.delete(id);
  }
}
`,
      },
      {
        path: "src/middleware/logging.middleware.ts",
        content: `import type { Middleware } from "@mcp-kit/core";
import type { ToolContext } from "@mcp-kit/core";

type NextFunction = () => Promise<unknown>;

/**
 * LoggingMiddleware — logs all tool invocations with timing.
 */
export class LoggingMiddleware implements Middleware {
  async execute(ctx: ToolContext, next: NextFunction): Promise<unknown> {
    const start = Date.now();
    console.error(\`[LOG] → \${ctx.tool.name}\`, JSON.stringify(ctx.args));

    const result = await next();

    const ms = Date.now() - start;
    console.error(\`[LOG] ← \${ctx.tool.name} (\${ms}ms)\`);

    return result;
  }
}
`,
      },
      {
        path: "src/tools/example.tools.ts",
        content: `import "reflect-metadata";
import { z } from "zod";
import { McpTools, McpTool, McpParam, McpInject } from "@mcp-kit/core";
import { ExampleRepository } from "../repositories/example.repository.js";

/**
 * ExampleTools — demonstrates IoC injection + tool registration.
 */
export class ExampleTools {
  constructor(
    @McpInject(ExampleRepository) private readonly repo: ExampleRepository
  ) {}

  async getItem(id: string): Promise<string> {
    const item = await this.repo.findById(id);
    if (!item) return JSON.stringify({ error: "Not found", id });
    return JSON.stringify(item);
  }

  async listItems(): Promise<string> {
    const items = await this.repo.findAll();
    return JSON.stringify(items);
  }

  async createItem(id: string, name: string): Promise<string> {
    await this.repo.save(id, { name, createdAt: new Date().toISOString() });
    return JSON.stringify({ success: true, id });
  }
}

// Apply decorators
McpTools()(ExampleTools);

McpParam(z.string().min(1), { description: "Item ID to retrieve" })(
  ExampleTools.prototype.getItem, undefined, 0
);
McpTool({ description: "Get an item by ID", tags: ["example"] })(
  ExampleTools.prototype.getItem
);

McpTool({ description: "List all items", tags: ["example"] })(
  ExampleTools.prototype.listItems
);

McpParam(z.string().min(1), { description: "Item ID" })(
  ExampleTools.prototype.createItem, undefined, 0
);
McpParam(z.string().min(1), { description: "Item name" })(
  ExampleTools.prototype.createItem, undefined, 1
);
McpTool({ description: "Create a new item", tags: ["example"] })(
  ExampleTools.prototype.createItem
);
`,
      },
      {
        path: "tests/example.test.ts",
        content: `import "reflect-metadata";
import { describe, it, expect, beforeEach } from "vitest";
import { McpApplication, McpTestContext } from "@mcp-kit/core";
import { ExampleTools } from "../src/tools/example.tools.js";
import { ExampleRepository } from "../src/repositories/example.repository.js";

describe("ExampleTools", () => {
  let ctx: McpTestContext;

  beforeEach(() => {
    const app = new McpApplication("test");
    app.register(ExampleRepository);
    app.registerTools(ExampleTools);
    ctx = new McpTestContext(app);
  });

  it("createItem and getItem round-trip", async () => {
    await ctx.call("create_item", { id: "1", name: "Widget" });
    const result = await ctx.call("get_item", { id: "1" });
    const data = JSON.parse(result as string) as { name: string };
    expect(data.name).toBe("Widget");
  });

  it("listItems returns all created items", async () => {
    await ctx.call("create_item", { id: "a", name: "Alpha" });
    await ctx.call("create_item", { id: "b", name: "Beta" });
    const result = await ctx.call("list_items", {});
    const items = JSON.parse(result as string) as unknown[];
    expect(items).toHaveLength(2);
  });

  it("getItem returns error for missing id", async () => {
    const result = await ctx.call("get_item", { id: "missing" });
    const data = JSON.parse(result as string) as { error: string };
    expect(data.error).toBe("Not found");
  });
});
`,
      },
      {
        path: ".gitignore",
        content: `node_modules/
dist/
*.js.map
.env
.env.local
`,
      },
    ];
  },
};

// ─── Template validation ──────────────────────────────────────────────────────

/** Required files that every template must include */
const REQUIRED_PATHS = ["package.json", "tsconfig.json", "src/index.ts"];

export interface TemplateValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate a template's structure and compatibility.
 *
 * Checks:
 * 1. Required files are present
 * 2. package.json is valid JSON with required fields
 * 3. tsconfig.json has decorator support enabled
 * 4. @mcp-kit/core is listed as a dependency
 */
export function validateTemplate(
  template: Template,
  projectName = "test-project"
): TemplateValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let files: TemplateFile[];
  try {
    files = template.generate(projectName);
  } catch (err) {
    return {
      valid: false,
      errors: [`Template generate() threw: ${err instanceof Error ? err.message : String(err)}`],
      warnings: [],
    };
  }

  const pathSet = new Set(files.map((f) => f.path));

  // 1. Required files check
  for (const required of REQUIRED_PATHS) {
    if (!pathSet.has(required)) {
      errors.push(`Missing required file: ${required}`);
    }
  }

  // 2. package.json validation
  const pkgFile = files.find((f) => f.path === "package.json");
  if (pkgFile) {
    try {
      const pkg = JSON.parse(pkgFile.content) as {
        name?: string;
        version?: string;
        type?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };

      if (!pkg.name) errors.push("package.json: missing 'name' field");
      if (!pkg.version) errors.push("package.json: missing 'version' field");
      if (pkg.type !== "module") warnings.push("package.json: 'type' should be 'module' for ESM");

      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (!allDeps["@mcp-kit/core"]) {
        errors.push("package.json: missing '@mcp-kit/core' dependency");
      }
      if (!allDeps["reflect-metadata"]) {
        warnings.push("package.json: missing 'reflect-metadata' dependency (required for decorators)");
      }
      if (!pkg.scripts?.["dev"]) {
        warnings.push("package.json: no 'dev' script defined");
      }
    } catch {
      errors.push("package.json: invalid JSON");
    }
  }

  // 3. tsconfig.json decorator support
  const tsconfigFile = files.find((f) => f.path === "tsconfig.json");
  if (tsconfigFile) {
    try {
      const tsconfig = JSON.parse(tsconfigFile.content) as {
        compilerOptions?: {
          experimentalDecorators?: boolean;
          emitDecoratorMetadata?: boolean;
        };
      };
      if (!tsconfig.compilerOptions?.experimentalDecorators) {
        errors.push("tsconfig.json: 'experimentalDecorators' must be true");
      }
      if (!tsconfig.compilerOptions?.emitDecoratorMetadata) {
        errors.push("tsconfig.json: 'emitDecoratorMetadata' must be true");
      }
    } catch {
      errors.push("tsconfig.json: invalid JSON");
    }
  }

  // 4. Duplicate path check
  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.path)) {
      errors.push(`Duplicate file path: ${file.path}`);
    }
    seen.add(file.path);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

// ─── Registry ─────────────────────────────────────────────────────────────────

const TEMPLATES = new Map<string, Template>([
  ["typescript", typescriptTemplate],
  ["typescript-middleware", typescriptMiddlewareTemplate],
  ["typescript-fullstack", typescriptFullstackTemplate],
]);

export function getTemplate(id: string): Template | undefined {
  return TEMPLATES.get(id);
}

export function listTemplates(): TemplateMetadata[] {
  return Array.from(TEMPLATES.values()).map((t) => t.metadata);
}
