import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as os from "node:os";
import * as path from "node:path";
import { promises as fs } from "node:fs";
import {
  FileSystemIntegration,
  LocalFileSystemAdapter,
  validateSandboxPath,
  detectMimeType,
} from "../src/filesystem-integration.js";

// ─── Test Helpers ─────────────────────────────────────────────────────────────

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-kit-fs-test-"));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

// ─── validateSandboxPath Tests ────────────────────────────────────────────────

describe("validateSandboxPath", () => {
  it("should allow paths within allowed root", () => {
    const resolved = validateSandboxPath(
      path.join(tmpDir, "file.txt"),
      [tmpDir]
    );
    expect(resolved).toBe(path.join(tmpDir, "file.txt"));
  });

  it("should deny paths outside allowed root", () => {
    expect(() =>
      validateSandboxPath("/etc/passwd", [tmpDir])
    ).toThrow("MCPKIT-INTEGR-FS-001");
  });

  it("should deny path traversal via ..", () => {
    expect(() =>
      validateSandboxPath(path.join(tmpDir, "../../../etc/passwd"), [tmpDir])
    ).toThrow("MCPKIT-INTEGR-FS-001");
  });

  it("should allow the root itself", () => {
    const resolved = validateSandboxPath(tmpDir, [tmpDir]);
    expect(resolved).toBe(path.resolve(tmpDir));
  });
});

// ─── detectMimeType Tests ─────────────────────────────────────────────────────

describe("detectMimeType", () => {
  it("should detect text/plain for .txt", () => {
    expect(detectMimeType("file.txt")).toBe("text/plain");
  });

  it("should detect application/json for .json", () => {
    expect(detectMimeType("data.json")).toBe("application/json");
  });

  it("should detect image/png for .png", () => {
    expect(detectMimeType("image.png")).toBe("image/png");
  });

  it("should detect application/pdf for .pdf", () => {
    expect(detectMimeType("report.pdf")).toBe("application/pdf");
  });

  it("should return application/octet-stream for unknown extension", () => {
    expect(detectMimeType("file.xyz")).toBe("application/octet-stream");
  });
});

// ─── LocalFileSystemAdapter Tests ────────────────────────────────────────────

describe("LocalFileSystemAdapter", () => {
  let adapter: LocalFileSystemAdapter;

  beforeEach(() => {
    adapter = new LocalFileSystemAdapter();
  });

  it("should write and read a file", async () => {
    const filePath = path.join(tmpDir, "test.txt");
    await adapter.write(filePath, "Hello World");
    const buffer = await adapter.read(filePath);
    expect(buffer.toString()).toBe("Hello World");
  });

  it("should create parent directories on write", async () => {
    const filePath = path.join(tmpDir, "nested", "deep", "file.txt");
    await adapter.write(filePath, "content");
    expect(await adapter.exists(filePath)).toBe(true);
  });

  it("should list directory contents", async () => {
    await fs.writeFile(path.join(tmpDir, "a.txt"), "a");
    await fs.writeFile(path.join(tmpDir, "b.txt"), "b");
    const entries = await adapter.list(tmpDir);
    expect(entries.map((e) => e.name).sort()).toEqual(["a.txt", "b.txt"]);
  });

  it("should delete a file", async () => {
    const filePath = path.join(tmpDir, "to-delete.txt");
    await adapter.write(filePath, "content");
    await adapter.delete(filePath);
    expect(await adapter.exists(filePath)).toBe(false);
  });

  it("should check file existence", async () => {
    const filePath = path.join(tmpDir, "exists.txt");
    expect(await adapter.exists(filePath)).toBe(false);
    await adapter.write(filePath, "content");
    expect(await adapter.exists(filePath)).toBe(true);
  });

  it("should return stat info", async () => {
    const filePath = path.join(tmpDir, "stat.txt");
    await adapter.write(filePath, "hello");
    const stat = await adapter.stat(filePath);
    expect(stat.size).toBe(5);
    expect(stat.isDirectory).toBe(false);
  });
});

// ─── FileSystemIntegration Tests ──────────────────────────────────────────────

describe("FileSystemIntegration", () => {
  it("should throw if no allowedRoots provided", () => {
    expect(
      () => new FileSystemIntegration({ allowedRoots: [] })
    ).toThrow("at least one allowedRoot is required");
  });

  it("should initialize successfully with valid root", async () => {
    const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
    await expect(integration.onInit()).resolves.not.toThrow();
  });

  it("should throw on onInit if root does not exist", async () => {
    const integration = new FileSystemIntegration({
      allowedRoots: ["/nonexistent/path/xyz"],
    });
    await expect(integration.onInit()).rejects.toThrow("MCPKIT-INTEGR-FS-003");
  });

  it("should shutdown without throwing", async () => {
    const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
    await integration.onInit();
    await expect(integration.onShutdown()).resolves.not.toThrow();
  });

  describe("read", () => {
    it("should read a file and return content with MIME type", async () => {
      const filePath = path.join(tmpDir, "readme.md");
      await fs.writeFile(filePath, "# Hello");
      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();

      const result = await integration.read(filePath);
      expect(result.content).toBe("# Hello");
      expect(result.mimeType).toBe("text/markdown");
      expect(result.size).toBe(7);
    });

    it("should throw MCPKIT-INTEGR-FS-001 for path outside sandbox", async () => {
      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();
      await expect(integration.read("/etc/passwd")).rejects.toThrow("MCPKIT-INTEGR-FS-001");
    });

    it("should throw MCPKIT-INTEGR-FS-002 for files exceeding size limit", async () => {
      const filePath = path.join(tmpDir, "large.txt");
      await fs.writeFile(filePath, "x".repeat(100));
      const integration = new FileSystemIntegration({
        allowedRoots: [tmpDir],
        maxFileSizeBytes: 50, // 50 bytes limit
      });
      await integration.onInit();
      await expect(integration.read(filePath)).rejects.toThrow("MCPKIT-INTEGR-FS-002");
    });
  });

  describe("write", () => {
    it("should write a file within sandbox", async () => {
      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();
      const filePath = path.join(tmpDir, "output.txt");
      await integration.write(filePath, "Hello");
      const content = await fs.readFile(filePath, "utf-8");
      expect(content).toBe("Hello");
    });

    it("should create parent directories automatically", async () => {
      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();
      const filePath = path.join(tmpDir, "nested", "file.txt");
      await integration.write(filePath, "content");
      expect(await fs.access(filePath).then(() => true).catch(() => false)).toBe(true);
    });

    it("should deny writes outside sandbox", async () => {
      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();
      await expect(integration.write("/tmp/evil.txt", "bad")).rejects.toThrow(
        "MCPKIT-INTEGR-FS-001"
      );
    });
  });

  describe("list", () => {
    it("should list directory contents", async () => {
      await fs.writeFile(path.join(tmpDir, "a.txt"), "a");
      await fs.writeFile(path.join(tmpDir, "b.txt"), "b");
      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();

      const entries = await integration.list(tmpDir);
      expect(entries.map((e) => e.name).sort()).toEqual(["a.txt", "b.txt"]);
    });

    it("should list recursively", async () => {
      await fs.mkdir(path.join(tmpDir, "sub"), { recursive: true });
      await fs.writeFile(path.join(tmpDir, "root.txt"), "r");
      await fs.writeFile(path.join(tmpDir, "sub", "child.txt"), "c");

      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();

      const entries = await integration.list(tmpDir, { recursive: true });
      const names = entries.map((e) => e.name);
      expect(names).toContain("root.txt");
      expect(names).toContain("child.txt");
    });
  });

  describe("search", () => {
    it("should find files matching a glob pattern", async () => {
      await fs.writeFile(path.join(tmpDir, "foo.ts"), "");
      await fs.writeFile(path.join(tmpDir, "bar.ts"), "");
      await fs.writeFile(path.join(tmpDir, "baz.js"), "");

      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();

      const results = await integration.search(tmpDir, "*.ts");
      expect(results).toHaveLength(2);
      expect(results.every((r) => r.endsWith(".ts"))).toBe(true);
    });

    it("should respect maxResults limit", async () => {
      for (let i = 0; i < 10; i++) {
        await fs.writeFile(path.join(tmpDir, `file${i}.txt`), "");
      }

      const integration = new FileSystemIntegration({
        allowedRoots: [tmpDir],
        maxSearchResults: 3,
      });
      await integration.onInit();

      const results = await integration.search(tmpDir, "*.txt", { maxResults: 3 });
      expect(results).toHaveLength(3);
    });
  });

  describe("grep", () => {
    it("should find lines matching a string pattern", async () => {
      await fs.writeFile(
        path.join(tmpDir, "code.ts"),
        "// TODO: fix this\nconst x = 1;\n// TODO: also this"
      );

      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();

      const matches = await integration.grep(tmpDir, "TODO");
      expect(matches).toHaveLength(2);
      expect(matches[0].line).toBe(1);
      expect(matches[1].line).toBe(3);
    });

    it("should support regex patterns", async () => {
      await fs.writeFile(
        path.join(tmpDir, "code.ts"),
        "// TODO: fix\n// FIXME: broken\nconst x = 1;"
      );

      const integration = new FileSystemIntegration({ allowedRoots: [tmpDir] });
      await integration.onInit();

      const matches = await integration.grep(tmpDir, "TODO|FIXME", { isRegex: true });
      expect(matches).toHaveLength(2);
    });

    it("should respect maxMatchesPerFile limit", async () => {
      const lines = Array.from({ length: 30 }, (_, i) => `// TODO ${i}`).join("\n");
      await fs.writeFile(path.join(tmpDir, "many.ts"), lines);

      const integration = new FileSystemIntegration({
        allowedRoots: [tmpDir],
        maxMatchesPerFile: 5,
      });
      await integration.onInit();

      const matches = await integration.grep(tmpDir, "TODO");
      expect(matches).toHaveLength(5);
    });
  });
});
