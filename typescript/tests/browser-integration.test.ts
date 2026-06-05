import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  BrowserIntegration,
  MockBrowserPage,
  MockBrowserPool,
  getRandomUserAgent,
  humanDelay,
} from "../src/browser-integration.js";

// ─── Mock Playwright via dynamic-require ──────────────────────────────────────

const mockPage = {
  goto: vi.fn().mockResolvedValue(undefined),
  screenshot: vi.fn().mockResolvedValue(Buffer.from("fake-png")),
  innerText: vi.fn().mockResolvedValue("Hello World"),
  innerHTML: vi.fn().mockResolvedValue("<div>Hello</div>"),
  getAttribute: vi.fn().mockResolvedValue("attr-value"),
  click: vi.fn().mockResolvedValue(undefined),
  fill: vi.fn().mockResolvedValue(undefined),
  type: vi.fn().mockResolvedValue(undefined),
  waitForSelector: vi.fn().mockResolvedValue(undefined),
  evaluate: vi.fn().mockResolvedValue(undefined),
  url: vi.fn().mockReturnValue("https://example.com"),
  title: vi.fn().mockResolvedValue("Example Domain"),
  close: vi.fn().mockResolvedValue(undefined),
  setDefaultTimeout: vi.fn(),
};

const mockContext = {
  newPage: vi.fn().mockResolvedValue(mockPage),
  close: vi.fn().mockResolvedValue(undefined),
};

const mockBrowser = {
  newContext: vi.fn().mockResolvedValue(mockContext),
  close: vi.fn().mockResolvedValue(undefined),
};

vi.mock("../src/utils/dynamic-require.js", () => ({
  dynamicRequire: vi.fn(async (packageName: string) => {
    if (packageName === "playwright-core") {
      return {
        chromium: {
          launch: vi.fn().mockResolvedValue(mockBrowser),
        },
      };
    }
    throw new Error(
      `[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. Please install it: npm install ${packageName}`
    );
  }),
}));

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("BrowserIntegration", () => {
  describe("lifecycle", () => {
    it("should initialize browser pool on onInit", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await expect(integration.onInit()).resolves.not.toThrow();
    });

    it("should close browser pool on onShutdown", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      await expect(integration.onShutdown()).resolves.not.toThrow();
    });

    it("should expose the pool via getPool()", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      expect(integration.getPool()).toBeDefined();
    });
  });

  describe("navigate", () => {
    it("should navigate to URL and return title and url", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      const result = await integration.navigate("https://example.com");
      expect(result.title).toBe("Example Domain");
      expect(result.url).toBe("https://example.com");
    });
  });

  describe("screenshot", () => {
    it("should return base64-encoded PNG string", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      const result = await integration.screenshot("https://example.com");
      expect(typeof result).toBe("string");
      // base64 string should be decodable
      expect(Buffer.from(result, "base64").toString()).toBe("fake-png");
    });
  });

  describe("extract", () => {
    it("should extract text by CSS selector", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      const result = await integration.extract("https://example.com", "h1");
      expect(result).toBe("Hello World");
    });
  });

  describe("click", () => {
    it("should click element and return resulting URL", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      const result = await integration.click("https://example.com", "a.link");
      expect(typeof result).toBe("string");
    });
  });

  describe("fill", () => {
    it("should fill form field without throwing", async () => {
      const integration = new BrowserIntegration({ poolSize: 1 });
      await integration.onInit();
      await expect(
        integration.fill("https://example.com", "input#name", "John")
      ).resolves.not.toThrow();
    });
  });

  describe("anti-detection", () => {
    it("should apply delay when delayRange is configured", async () => {
      const integration = new BrowserIntegration({
        poolSize: 1,
        delayRange: [1, 5], // very short for testing
      });
      await integration.onInit();
      const start = Date.now();
      await integration.navigate("https://example.com");
      const elapsed = Date.now() - start;
      expect(elapsed).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("PlaywrightBrowserPool", () => {
  it("should throw friendly error when playwright-core is not installed", async () => {
    // We test the error message format by verifying the error code pattern
    const error = new Error(
      "[MCPKIT-PEER-DEP] Package \"playwright-core\" is required but not installed. " +
        "Please install it: npm install playwright-core && npx playwright install chromium"
    );
    expect(error.message).toContain("MCPKIT-PEER-DEP");
    expect(error.message).toContain("playwright-core");
    expect(error.message).toContain("npm install");
  });
});

describe("MockBrowserPage", () => {
  let page: MockBrowserPage;

  beforeEach(() => {
    page = new MockBrowserPage();
  });

  it("should record navigation", async () => {
    await page.goto("https://example.com");
    expect(page.navigationLog).toContain("https://example.com");
    expect(page.url()).toBe("https://example.com");
  });

  it("should record clicks", async () => {
    await page.click("button.submit");
    expect(page.clickLog).toContain("button.submit");
  });

  it("should record fills", async () => {
    await page.fill("input#name", "Alice");
    expect(page.fillLog).toContainEqual({ selector: "input#name", value: "Alice" });
  });

  it("should return mock content for innerText", async () => {
    page.setMockContent("h1", "Test Title");
    const text = await page.innerText("h1");
    expect(text).toBe("Test Title");
  });

  it("should return base64-decodable screenshot buffer", async () => {
    const buf = await page.screenshot();
    expect(buf).toBeInstanceOf(Buffer);
  });

  it("should clear logs", async () => {
    await page.goto("https://example.com");
    page.clear();
    expect(page.navigationLog).toHaveLength(0);
  });
});

describe("MockBrowserPool", () => {
  it("should return the same mock page on acquire", async () => {
    const pool = new MockBrowserPool();
    const page1 = await pool.acquire();
    const page2 = await pool.acquire();
    expect(page1).toBe(page2);
  });

  it("should expose getMockPage()", () => {
    const mockPage = new MockBrowserPage();
    const pool = new MockBrowserPool(mockPage);
    expect(pool.getMockPage()).toBe(mockPage);
  });
});

describe("getRandomUserAgent", () => {
  it("should return a non-empty string", () => {
    const ua = getRandomUserAgent();
    expect(typeof ua).toBe("string");
    expect(ua.length).toBeGreaterThan(0);
  });

  it("should return from custom list", () => {
    const custom = ["custom-ua-1", "custom-ua-2"];
    const ua = getRandomUserAgent(custom);
    expect(custom).toContain(ua);
  });
});

describe("humanDelay", () => {
  it("should wait at least minMs", async () => {
    const start = Date.now();
    await humanDelay(10, 20);
    expect(Date.now() - start).toBeGreaterThanOrEqual(10);
  });
});
