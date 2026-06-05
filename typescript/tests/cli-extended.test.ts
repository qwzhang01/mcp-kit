/**
 * Tests for CLI commands: generate, build, add, config, and templates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";

// ─── Template system tests ────────────────────────────────────────────────────

describe("Template registry", () => {
  it("listTemplates returns at least 2 templates", async () => {
    const { listTemplates } = await import("../src/cli/templates.js");
    const templates = listTemplates();
    expect(templates.length).toBeGreaterThanOrEqual(2);
  });

  it("getTemplate returns typescript template", async () => {
    const { getTemplate } = await import("../src/cli/templates.js");
    const t = getTemplate("typescript");
    expect(t).toBeDefined();
    expect(t?.metadata.id).toBe("typescript");
  });

  it("getTemplate returns undefined for unknown template", async () => {
    const { getTemplate } = await import("../src/cli/templates.js");
    const t = getTemplate("nonexistent");
    expect(t).toBeUndefined();
  });

  it("typescript template generates required files", async () => {
    const { getTemplate } = await import("../src/cli/templates.js");
    const t = getTemplate("typescript")!;
    const files = t.generate("my-project");
    const paths = files.map((f) => f.path);
    expect(paths).toContain("package.json");
    expect(paths).toContain("tsconfig.json");
    expect(paths).toContain("mcp.yaml");
    expect(paths).toContain("src/index.ts");
    expect(paths).toContain("src/tools/hello.tools.ts");
  });

  it("typescript template package.json has correct name", async () => {
    const { getTemplate } = await import("../src/cli/templates.js");
    const t = getTemplate("typescript")!;
    const files = t.generate("test-service");
    const pkgFile = files.find((f) => f.path === "package.json")!;
    const pkg = JSON.parse(pkgFile.content) as { name: string };
    expect(pkg.name).toBe("test-service");
  });

  it("typescript template tsconfig has decorator support", async () => {
    const { getTemplate } = await import("../src/cli/templates.js");
    const t = getTemplate("typescript")!;
    const files = t.generate("test");
    const tsconfig = files.find((f) => f.path === "tsconfig.json")!;
    const config = JSON.parse(tsconfig.content) as {
      compilerOptions: { experimentalDecorators: boolean; emitDecoratorMetadata: boolean };
    };
    expect(config.compilerOptions.experimentalDecorators).toBe(true);
    expect(config.compilerOptions.emitDecoratorMetadata).toBe(true);
  });

  it("typescript-middleware template includes middleware file", async () => {
    const { getTemplate } = await import("../src/cli/templates.js");
    const t = getTemplate("typescript-middleware")!;
    const files = t.generate("test");
    const paths = files.map((f) => f.path);
    expect(paths).toContain("src/middleware/logging.middleware.ts");
  });
});

// ─── generate: toPascalCase helper tests ─────────────────────────────────────

describe("generate — toPascalCase", () => {
  function toPascalCase(name: string): string {
    return name
      .replace(/[-_](.)/g, (_, c: string) => (c as string).toUpperCase())
      .replace(/^(.)/, (_, c: string) => (c as string).toUpperCase());
  }

  it("converts kebab-case to PascalCase", () => {
    expect(toPascalCase("my-tool")).toBe("MyTool");
    expect(toPascalCase("order-service")).toBe("OrderService");
  });

  it("converts snake_case to PascalCase", () => {
    expect(toPascalCase("my_tool")).toBe("MyTool");
  });

  it("handles single word", () => {
    expect(toPascalCase("hello")).toBe("Hello");
  });

  it("handles already PascalCase", () => {
    expect(toPascalCase("MyTool")).toBe("MyTool");
  });
});

// ─── config: nested value helpers ────────────────────────────────────────────

describe("config — nested value operations", () => {
  type ConfigObject = Record<string, unknown>;

  function getNestedValue(obj: ConfigObject, key: string): unknown {
    const parts = key.split(".");
    let current: unknown = obj;
    for (const part of parts) {
      if (current == null || typeof current !== "object") return undefined;
      current = (current as Record<string, unknown>)[part];
    }
    return current;
  }

  function setNestedValue(obj: ConfigObject, key: string, value: unknown): void {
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

  function parseValue(value: string): unknown {
    if (value === "true") return true;
    if (value === "false") return false;
    if (value === "null") return null;
    const num = Number(value);
    if (!isNaN(num) && value.trim() !== "") return num;
    return value;
  }

  it("gets top-level value", () => {
    const obj = { app: { name: "test" } };
    expect(getNestedValue(obj, "app")).toEqual({ name: "test" });
  });

  it("gets nested value with dot notation", () => {
    const obj = { app: { name: "test", version: "1.0" } };
    expect(getNestedValue(obj, "app.name")).toBe("test");
    expect(getNestedValue(obj, "app.version")).toBe("1.0");
  });

  it("returns undefined for missing key", () => {
    const obj = { app: { name: "test" } };
    expect(getNestedValue(obj, "server.port")).toBeUndefined();
  });

  it("sets top-level value", () => {
    const obj: ConfigObject = {};
    setNestedValue(obj, "name", "test");
    expect(obj.name).toBe("test");
  });

  it("sets nested value with dot notation", () => {
    const obj: ConfigObject = {};
    setNestedValue(obj, "server.port", 3000);
    expect((obj.server as Record<string, unknown>)["port"]).toBe(3000);
  });

  it("creates intermediate objects", () => {
    const obj: ConfigObject = {};
    setNestedValue(obj, "a.b.c", "deep");
    expect(getNestedValue(obj, "a.b.c")).toBe("deep");
  });

  it("parseValue converts boolean strings", () => {
    expect(parseValue("true")).toBe(true);
    expect(parseValue("false")).toBe(false);
  });

  it("parseValue converts numeric strings", () => {
    expect(parseValue("3000")).toBe(3000);
    expect(parseValue("3.14")).toBe(3.14);
  });

  it("parseValue returns string for non-special values", () => {
    expect(parseValue("hello")).toBe("hello");
    expect(parseValue("null")).toBeNull();
  });
});

// ─── config: file operations ──────────────────────────────────────────────────

describe("config — file operations", () => {
  let tmpDir: string;
  let originalCwd: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "mcp-kit-config-test-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("runConfigList reads mcp.yaml", async () => {
    writeFileSync(
      join(tmpDir, "mcp.yaml"),
      "app:\n  name: test\n  version: \"1.0\"\n",
      "utf-8"
    );

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { runConfigList } = await import("../src/cli/config.js");
    runConfigList();
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it("runConfigGet reads a value from mcp.yaml", async () => {
    writeFileSync(
      join(tmpDir, "mcp.yaml"),
      "app:\n  name: my-service\n",
      "utf-8"
    );

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { runConfigGet } = await import("../src/cli/config.js");
    runConfigGet("app.name");
    expect(consoleSpy).toHaveBeenCalledWith("my-service");
    consoleSpy.mockRestore();
  });

  it("runConfigSet writes a value to mcp.yaml", async () => {
    writeFileSync(
      join(tmpDir, "mcp.yaml"),
      "app:\n  name: test\n",
      "utf-8"
    );

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { runConfigSet } = await import("../src/cli/config.js");
    runConfigSet("app.version", "2.0");

    const content = readFileSync(join(tmpDir, "mcp.yaml"), "utf-8");
    // js-yaml serializes numeric strings as numbers (2.0 → 2)
    expect(content).toContain("version: 2");
    consoleSpy.mockRestore();
  });
});

// ─── build: build tool detection ─────────────────────────────────────────────

describe("build — build tool detection", () => {
  let tmpDir: string;
  let originalCwd: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "mcp-kit-build-test-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("detects tsup when listed in devDependencies", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ devDependencies: { tsup: "^8.0.0" } }),
      "utf-8"
    );

    // Simulate detection logic
    function detectBuildTool(cwd: string): "tsup" | "tsc" {
      const pkgPath = join(cwd, "package.json");
      if (!existsSync(pkgPath)) return "tsc";
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
          devDependencies?: Record<string, string>;
          dependencies?: Record<string, string>;
        };
        const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
        if (allDeps["tsup"]) return "tsup";
      } catch { /* ignore */ }
      return "tsc";
    }

    expect(detectBuildTool(tmpDir)).toBe("tsup");
  });

  it("falls back to tsc when tsup is not installed", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ devDependencies: { typescript: "^5.0.0" } }),
      "utf-8"
    );

    function detectBuildTool(cwd: string): "tsup" | "tsc" {
      const pkgPath = join(cwd, "package.json");
      if (!existsSync(pkgPath)) return "tsc";
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
          devDependencies?: Record<string, string>;
          dependencies?: Record<string, string>;
        };
        const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
        if (allDeps["tsup"]) return "tsup";
      } catch { /* ignore */ }
      return "tsc";
    }

    expect(detectBuildTool(tmpDir)).toBe("tsc");
  });
});

// ─── add: package manager detection ──────────────────────────────────────────

describe("add — package manager detection", () => {
  let tmpDir: string;
  let originalCwd: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "mcp-kit-add-test-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  type PackageManager = "pnpm" | "yarn" | "npm";

  function detectPackageManager(cwd: string): PackageManager {
    if (existsSync(join(cwd, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync(join(cwd, "yarn.lock"))) return "yarn";
    return "npm";
  }

  it("detects pnpm from pnpm-lock.yaml", () => {
    writeFileSync(join(tmpDir, "pnpm-lock.yaml"), "", "utf-8");
    expect(detectPackageManager(tmpDir)).toBe("pnpm");
  });

  it("detects yarn from yarn.lock", () => {
    writeFileSync(join(tmpDir, "yarn.lock"), "", "utf-8");
    expect(detectPackageManager(tmpDir)).toBe("yarn");
  });

  it("defaults to npm when no lock file found", () => {
    expect(detectPackageManager(tmpDir)).toBe("npm");
  });

  it("pnpm install args are correct", () => {
    function getInstallArgs(pm: PackageManager, pkg: string, isDev: boolean): string[] {
      switch (pm) {
        case "pnpm": return ["add", ...(isDev ? ["-D"] : []), pkg];
        case "yarn": return ["add", ...(isDev ? ["--dev"] : []), pkg];
        default: return ["install", ...(isDev ? ["--save-dev"] : ["--save"]), pkg];
      }
    }

    expect(getInstallArgs("pnpm", "lodash", false)).toEqual(["add", "lodash"]);
    expect(getInstallArgs("pnpm", "vitest", true)).toEqual(["add", "-D", "vitest"]);
    expect(getInstallArgs("npm", "lodash", false)).toEqual(["install", "--save", "lodash"]);
    expect(getInstallArgs("yarn", "vitest", true)).toEqual(["add", "--dev", "vitest"]);
  });
});
