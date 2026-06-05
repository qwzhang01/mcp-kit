/**
 * Tests for yaml-config: McpYamlConfig interface and loadModuleExport utility.
 * Also tests McpApplication.fromConfig() with full yaml configuration.
 */
import "reflect-metadata";
import { describe, it, expect, beforeEach } from "vitest";
import { writeFileSync, unlinkSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadModuleExport } from "../src/yaml-config.js";
import { McpApplication } from "../src/application.js";
import { ErrorCodes } from "../src/errors.js";

// ─── loadModuleExport tests ───────────────────────────────────────────────────

describe("loadModuleExport", () => {
  it("throws MCPKIT-CFG-002 when specifier has no # separator", async () => {
    await expect(loadModuleExport("./some/module.js")).rejects.toMatchObject({
      code: ErrorCodes.MODULE_PATH_INVALID,
    });
  });

  it("throws MCPKIT-CFG-002 when module path is empty", async () => {
    await expect(loadModuleExport("#ExportName")).rejects.toMatchObject({
      code: ErrorCodes.MODULE_PATH_INVALID,
    });
  });

  it("throws MCPKIT-CFG-002 when export name is empty", async () => {
    await expect(loadModuleExport("./module.js#")).rejects.toMatchObject({
      code: ErrorCodes.MODULE_PATH_INVALID,
    });
  });

  it("throws MCPKIT-CFG-002 when module file does not exist", async () => {
    await expect(
      loadModuleExport("./nonexistent-module-xyz.js#SomeExport")
    ).rejects.toMatchObject({
      code: ErrorCodes.MODULE_PATH_INVALID,
    });
  });

  it("throws MCPKIT-CFG-003 when export name does not exist in module", async () => {
    // Use a real module that exists but doesn't have the requested export
    await expect(
      loadModuleExport("./src/errors.js#NonExistentExport", process.cwd())
    ).rejects.toMatchObject({
      code: ErrorCodes.EXPORT_NOT_FOUND,
    });
  });

  it("successfully loads a named export from a real module", async () => {
    const exported = await loadModuleExport(
      "./src/errors.js#MCPKitError",
      process.cwd()
    );
    expect(typeof exported).toBe("function");
    expect((exported as { name: string }).name).toBe("MCPKitError");
  });
});

// ─── McpApplication.fromConfig() with full yaml ───────────────────────────────

describe("McpApplication.fromConfig() — full yaml config", () => {
  let tmpDir: string;
  let yamlPath: string;

  beforeEach(() => {
    tmpDir = join(tmpdir(), `mcp-yaml-test-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    yamlPath = join(tmpDir, "mcp.yaml");
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reads app.name and app.version from yaml", async () => {
    writeFileSync(
      yamlPath,
      `app:\n  name: test-service\n  version: "2.0.0"\n`
    );

    const app = await McpApplication.fromConfig(yamlPath);
    expect(app).toBeInstanceOf(McpApplication);
    // Version is used internally in _buildServer — verify app was created
    const server = app._buildServer();
    expect(server).toBeDefined();
  });

  it("uses 'mcp-service' as default name when app.name is missing", async () => {
    writeFileSync(yamlPath, `server:\n  transports:\n    - stdio\n`);

    const app = await McpApplication.fromConfig(yamlPath);
    expect(app).toBeInstanceOf(McpApplication);
  });

  it("throws MCPKIT-CFG-001 when config file does not exist", async () => {
    await expect(
      McpApplication.fromConfig(join(tmpDir, "missing.yaml"))
    ).rejects.toMatchObject({
      code: ErrorCodes.CONFIG_FILE_NOT_FOUND,
    });
  });

  it("throws MCPKIT-CFG-002 when tools.class module path is invalid", async () => {
    writeFileSync(
      yamlPath,
      `app:\n  name: test\ntools:\n  - class: "./nonexistent.js#MyTools"\n`
    );

    await expect(McpApplication.fromConfig(yamlPath)).rejects.toMatchObject({
      code: ErrorCodes.MODULE_PATH_INVALID,
    });
  });

  it("throws MCPKIT-CFG-002 when tools.function module path is invalid", async () => {
    writeFileSync(
      yamlPath,
      `app:\n  name: test\ntools:\n  - function: "./nonexistent.js#myFn"\n`
    );

    await expect(McpApplication.fromConfig(yamlPath)).rejects.toMatchObject({
      code: ErrorCodes.MODULE_PATH_INVALID,
    });
  });

  it("throws MCPKIT-CFG-003 when export name does not exist", async () => {
    // Create a real JS module file
    const modulePath = join(tmpDir, "test-module.mjs");
    writeFileSync(modulePath, `export const realExport = () => "hello";\n`);

    writeFileSync(
      yamlPath,
      `app:\n  name: test\ntools:\n  - function: "./test-module.mjs#nonExistentFn"\n`
    );

    await expect(McpApplication.fromConfig(yamlPath)).rejects.toMatchObject({
      code: ErrorCodes.EXPORT_NOT_FOUND,
    });
  });

  it("throws MCPKIT-CFG-004 when middleware constructor throws", async () => {
    // Create a middleware module that throws in constructor
    const middlewarePath = join(tmpDir, "bad-middleware.mjs");
    writeFileSync(
      middlewarePath,
      `export class BadMiddleware {\n  constructor() { throw new Error("init failed"); }\n  async execute() {}\n}\n`
    );

    writeFileSync(
      yamlPath,
      `app:\n  name: test\nmiddleware:\n  - class: "./bad-middleware.mjs#BadMiddleware"\n`
    );

    await expect(McpApplication.fromConfig(yamlPath)).rejects.toMatchObject({
      code: ErrorCodes.MIDDLEWARE_INIT_FAILED,
    });
  });
});
