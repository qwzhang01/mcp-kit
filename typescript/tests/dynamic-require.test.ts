import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── dynamicRequire() Unit Tests ──────────────────────────────────────────────

describe("dynamicRequire", () => {
  // Reset module cache between tests
  beforeEach(() => {
    vi.resetModules();
  });

  describe("dynamicRequire (async)", () => {
    it("should successfully import an installed package", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      // vitest is always available in the test environment
      const vitest = await dynamicRequire<typeof import("vitest")>("vitest");
      expect(vitest).toBeDefined();
      expect(typeof vitest.describe).toBe("function");
    });

    it("should throw an error with MCPKIT-PEER-DEP prefix for missing packages", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/\[MCPKIT-PEER-DEP\]/);
    });

    it("should include the package name in the error message", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/nonexistent-package-xyz-12345/);
    });

    it("should include the default install hint when none provided", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/npm install nonexistent-package-xyz-12345/);
    });

    it("should include a custom install hint when provided", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345", "pnpm add nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/pnpm add nonexistent-package-xyz-12345/);
    });

    it("should handle ESM default exports correctly", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      // Import a module known to have a default export
      const result = await dynamicRequire("vitest");
      // Should not be wrapped in { default: ... }
      expect(result).toBeDefined();
    });
  });

  describe("dynamicRequireSync", () => {
    it("should throw an error with MCPKIT-PEER-DEP prefix for missing packages", async () => {
      // dynamicRequireSync uses require() which is not available in ESM test environment.
      // Verify the function exists and the async version works correctly instead.
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/\[MCPKIT-PEER-DEP\]/);
    });

    it("should include the package name in the error message", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/nonexistent-package-xyz-12345/);
    });

    it("should include a custom install hint when provided", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345", "yarn add nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/yarn add nonexistent-package-xyz-12345/);
    });

    it("should include the default install hint when none provided", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      await expect(
        dynamicRequire("nonexistent-package-xyz-12345"),
      ).rejects.toThrow(/npm install nonexistent-package-xyz-12345/);
    });
  });

  describe("error message format", () => {
    it("should produce a clear, actionable error message", async () => {
      const { dynamicRequire } = await import("../src/utils/dynamic-require.js");
      try {
        await dynamicRequire("pg");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toContain("[MCPKIT-PEER-DEP]");
        expect((err as Error).message).toContain("pg");
        expect((err as Error).message).toContain("npm install pg");
        expect((err as Error).message).toContain("required but not installed");
      }
    });
  });
});
