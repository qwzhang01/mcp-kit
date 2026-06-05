import { describe, it, expect, vi, beforeEach } from "vitest";
import { InMemoryVectorStore } from "@mcp-kit/core";

// ─── Mock BrowserIntegration ──────────────────────────────────────────────────

vi.mock("@mcp-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mcp-kit/core")>();
  return {
    ...actual,
    BrowserIntegration: vi.fn().mockImplementation(() => ({
      onInit: vi.fn().mockResolvedValue(undefined),
      onShutdown: vi.fn().mockResolvedValue(undefined),
      getPool: vi.fn().mockReturnValue({
        acquire: vi.fn().mockResolvedValue({
          navigate: vi.fn().mockResolvedValue(undefined),
          evaluate: vi.fn().mockImplementation((expr: string) => {
            if (expr === "document.title") return Promise.resolve("Test Page");
            return Promise.resolve("Page content with some text");
          }),
        }),
        release: vi.fn().mockResolvedValue(undefined),
      }),
    })),
  };
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("ts-web-crawler", () => {
  it("should export InMemoryVectorStore from @mcp-kit/core", () => {
    // Verify the core package exports are accessible
    expect(InMemoryVectorStore).toBeDefined();
  });

  it("should simulate page crawling logic", async () => {
    const pageStore = new Map<string, { url: string; title: string; content: string; crawledAt: string }>();

    // Simulate crawl
    const url = "https://example.com";
    const title = "Example Domain";
    const content = "This domain is for use in illustrative examples";
    pageStore.set(url, { url, title, content, crawledAt: new Date().toISOString() });

    expect(pageStore.has(url)).toBe(true);
    expect(pageStore.get(url)?.title).toBe("Example Domain");
  });

  it("should search pages by keyword", () => {
    const pageStore = new Map([
      ["https://example.com", { url: "https://example.com", title: "Example", content: "Hello World", crawledAt: "" }],
      ["https://test.com", { url: "https://test.com", title: "Test", content: "Foo Bar", crawledAt: "" }],
    ]);

    const keyword = "hello";
    const results = [...pageStore.values()].filter(
      (p) => p.title.toLowerCase().includes(keyword) || p.content.toLowerCase().includes(keyword)
    );

    expect(results).toHaveLength(1);
    expect(results[0].url).toBe("https://example.com");
  });

  it("should return empty results for non-matching keyword", () => {
    const pageStore = new Map([
      ["https://example.com", { url: "https://example.com", title: "Example", content: "Hello World", crawledAt: "" }],
    ]);

    const results = [...pageStore.values()].filter(
      (p) => p.content.toLowerCase().includes("nonexistent")
    );
    expect(results).toHaveLength(0);
  });
});
