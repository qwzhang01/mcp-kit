/**
 * Browser Integration for mcp-kit.
 *
 * Provides:
 * - Browser pool management (Playwright-based)
 * - Built-in sandbox enforcement (timeout, resource limits)
 * - Anti-bot evasion strategies (UA rotation, random delays, viewport randomization)
 * - Common browser tools: navigate, screenshot, extract, click, fill
 * - IntegrationModule lifecycle support
 */

import type { IntegrationModule } from "./application.js";

// ─── Browser Types ────────────────────────────────────────────────────────────

export type WaitUntil = "load" | "domcontentloaded" | "networkidle" | "commit";

export interface NavigateOptions {
  waitUntil?: WaitUntil;
  timeoutMs?: number;
}

export interface ScreenshotOptions {
  /** Full page screenshot (default: false) */
  fullPage?: boolean;
  /** Output format (default: png) */
  type?: "png" | "jpeg" | "webp";
  /** JPEG/WebP quality (0-100) */
  quality?: number;
  /** Clip region */
  clip?: { x: number; y: number; width: number; height: number };
}

export interface ExtractOptions {
  /** CSS selector to extract text from */
  selector?: string;
  /** Extract attribute instead of text */
  attribute?: string;
  /** Extract all matching elements (default: false) */
  all?: boolean;
}

export interface FillOptions {
  /** Clear existing value before filling (default: true) */
  clear?: boolean;
  /** Delay between keystrokes in ms (for human-like typing) */
  delay?: number;
}

// ─── Browser Page Interface ───────────────────────────────────────────────────

/**
 * Browser page interface (Playwright-compatible).
 */
export interface BrowserPage {
  goto(url: string, options?: NavigateOptions): Promise<void>;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
  innerText(selector: string): Promise<string>;
  innerHTML(selector: string): Promise<string>;
  getAttribute(selector: string, attribute: string): Promise<string | null>;
  click(selector: string): Promise<void>;
  fill(selector: string, value: string, options?: FillOptions): Promise<void>;
  waitForSelector(selector: string, options?: { timeoutMs?: number }): Promise<void>;
  evaluate<T = unknown>(fn: string | ((...args: unknown[]) => T), ...args: unknown[]): Promise<T>;
  url(): string;
  title(): Promise<string>;
  close(): Promise<void>;
}

// ─── Browser Pool Interface ───────────────────────────────────────────────────

export interface BrowserPoolOptions {
  /** Number of browser instances in the pool (default: 2) */
  poolSize?: number;
  /** Max pages per browser instance (default: 10) */
  maxPagesPerInstance?: number;
  /** Default navigation timeout in ms (default: 30000) */
  defaultTimeoutMs?: number;
  /** User agent string (overrides random selection) */
  userAgent?: string;
  /** Random delay range [minMs, maxMs] for anti-detection */
  delayRange?: [number, number];
  /** Randomize viewport dimensions */
  viewportRandomization?: boolean;
  /** Proxy URL */
  proxyUrl?: string;
  /** Launch options passed to Playwright */
  launchOptions?: Record<string, unknown>;
}

export interface BrowserPool {
  acquire(): Promise<BrowserPage>;
  release(page: BrowserPage): Promise<void>;
  close(): Promise<void>;
}

// ─── Anti-detection Utilities ─────────────────────────────────────────────────

const DEFAULT_USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
];

const VIEWPORT_PRESETS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
];

export function getRandomUserAgent(userAgents?: string[]): string {
  const agents = userAgents ?? DEFAULT_USER_AGENTS;
  return agents[Math.floor(Math.random() * agents.length)];
}

export async function humanDelay(minMs = 500, maxMs = 2000): Promise<void> {
  const delay = minMs + Math.random() * (maxMs - minMs);
  await new Promise((r) => setTimeout(r, delay));
}

// ─── Playwright Browser Pool ──────────────────────────────────────────────────

/**
 * Playwright-based browser pool.
 * Manages a fixed number of browser instances; pages are created per-request and closed after use.
 */
export class PlaywrightBrowserPool implements BrowserPool {
  private browsers: unknown[] = [];
  private browserIndex = 0;
  private readonly options: Required<Pick<BrowserPoolOptions, "poolSize" | "defaultTimeoutMs">> &
    BrowserPoolOptions;

  constructor(options: BrowserPoolOptions = {}) {
    this.options = {
      poolSize: options.poolSize ?? 2,
      defaultTimeoutMs: options.defaultTimeoutMs ?? 30_000,
      ...options,
    };
  }

  async init(): Promise<void> {
    const playwright = await loadPlaywright();
    for (let i = 0; i < this.options.poolSize; i++) {
      const launchOpts: Record<string, unknown> = {
        ...(this.options.launchOptions ?? {}),
      };
      if (this.options.proxyUrl) {
        launchOpts.proxy = { server: this.options.proxyUrl };
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const browser = await (playwright as any).chromium.launch(launchOpts);
      this.browsers.push(browser);
    }
  }

  async acquire(): Promise<BrowserPage> {
    if (this.browsers.length === 0) {
      throw new Error("BrowserPool not initialized. Call BrowserIntegration.onInit() first.");
    }

    // Round-robin browser selection
    const browser = this.browsers[this.browserIndex % this.browsers.length];
    this.browserIndex++;

    const ua = this.options.userAgent ?? getRandomUserAgent();
    const viewport = this.options.viewportRandomization
      ? VIEWPORT_PRESETS[Math.floor(Math.random() * VIEWPORT_PRESETS.length)]
      : { width: 1280, height: 720 };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const context = await (browser as any).newContext({
      userAgent: ua,
      viewport,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const page = await (context as any).newPage();
    page.setDefaultTimeout(this.options.defaultTimeoutMs);

    return new PlaywrightPageAdapter(page, context);
  }

  async release(page: BrowserPage): Promise<void> {
    await page.close();
  }

  async close(): Promise<void> {
    for (const browser of this.browsers) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (browser as any).close();
    }
    this.browsers = [];
  }
}

/**
 * Adapts a Playwright Page to the BrowserPage interface.
 */
class PlaywrightPageAdapter implements BrowserPage {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private readonly page: any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private readonly context: any
  ) {}

  async goto(url: string, options?: NavigateOptions): Promise<void> {
    await this.page.goto(url, {
      waitUntil: options?.waitUntil ?? "load",
      timeout: options?.timeoutMs,
    });
  }

  async screenshot(options?: ScreenshotOptions): Promise<Buffer> {
    return this.page.screenshot({
      fullPage: options?.fullPage ?? false,
      type: options?.type ?? "png",
      quality: options?.quality,
      clip: options?.clip,
    });
  }

  async innerText(selector: string): Promise<string> {
    return this.page.innerText(selector);
  }

  async innerHTML(selector: string): Promise<string> {
    return this.page.innerHTML(selector);
  }

  async getAttribute(selector: string, attribute: string): Promise<string | null> {
    return this.page.getAttribute(selector, attribute);
  }

  async click(selector: string): Promise<void> {
    await this.page.click(selector);
  }

  async fill(selector: string, value: string, options?: FillOptions): Promise<void> {
    if (options?.clear !== false) {
      await this.page.fill(selector, "");
    }
    if (options?.delay) {
      await this.page.type(selector, value, { delay: options.delay });
    } else {
      await this.page.fill(selector, value);
    }
  }

  async waitForSelector(selector: string, options?: { timeoutMs?: number }): Promise<void> {
    await this.page.waitForSelector(selector, { timeout: options?.timeoutMs });
  }

  async evaluate<T = unknown>(fn: string | ((...args: unknown[]) => T), ...args: unknown[]): Promise<T> {
    return this.page.evaluate(fn, ...args);
  }

  url(): string {
    return this.page.url();
  }

  async title(): Promise<string> {
    return this.page.title();
  }

  async close(): Promise<void> {
    await this.page.close();
    await this.context.close();
  }
}

// ─── Load Playwright (optional dependency) ────────────────────────────────────

async function loadPlaywright(): Promise<unknown> {
  const { dynamicRequire } = await import("./utils/dynamic-require.js");
  return dynamicRequire("playwright-core", "npm install playwright-core && npx playwright install chromium");
}

// ─── BrowserIntegration ───────────────────────────────────────────────────────

/**
 * Browser integration module.
 * Manages a Playwright browser pool and provides built-in MCP Tools.
 *
 * @example
 * ```ts
 * const browser = new BrowserIntegration({ poolSize: 2 });
 * app.registerIntegration(browser);
 *
 * // Use in a tool:
 * const result = await browser.navigate("https://example.com");
 * ```
 */
export class BrowserIntegration implements IntegrationModule {
  private readonly pool: PlaywrightBrowserPool;
  private readonly options: BrowserPoolOptions;

  constructor(options: BrowserPoolOptions = {}) {
    this.options = options;
    this.pool = new PlaywrightBrowserPool(options);
  }

  async onInit(): Promise<void> {
    await this.pool.init();
  }

  async onShutdown(): Promise<void> {
    await this.pool.close();
  }

  /** Get the underlying browser pool (for advanced usage) */
  getPool(): BrowserPool {
    return this.pool;
  }

  /** Apply anti-detection delay if configured */
  private async applyDelay(): Promise<void> {
    if (this.options.delayRange) {
      const [min, max] = this.options.delayRange;
      await humanDelay(min, max);
    }
  }

  /**
   * Navigate to a URL and return the page title and final URL.
   */
  async navigate(url: string, options?: NavigateOptions): Promise<{ title: string; url: string }> {
    await this.applyDelay();
    const page = await this.pool.acquire();
    try {
      await page.goto(url, options);
      const title = await page.title();
      return { title, url: page.url() };
    } finally {
      await this.pool.release(page);
    }
  }

  /**
   * Take a screenshot of a URL and return base64-encoded PNG.
   */
  async screenshot(url: string, options?: ScreenshotOptions): Promise<string> {
    await this.applyDelay();
    const page = await this.pool.acquire();
    try {
      await page.goto(url);
      const buffer = await page.screenshot(options);
      return buffer.toString("base64");
    } finally {
      await this.pool.release(page);
    }
  }

  /**
   * Extract text from a URL using a CSS selector.
   */
  async extract(url: string, selector: string): Promise<string> {
    await this.applyDelay();
    const page = await this.pool.acquire();
    try {
      await page.goto(url);
      return await page.innerText(selector);
    } finally {
      await this.pool.release(page);
    }
  }

  /**
   * Click an element on a page and return the resulting URL.
   */
  async click(url: string, selector: string): Promise<string> {
    await this.applyDelay();
    const page = await this.pool.acquire();
    try {
      await page.goto(url);
      await page.click(selector);
      return page.url();
    } finally {
      await this.pool.release(page);
    }
  }

  /**
   * Fill a form field on a page.
   */
  async fill(url: string, selector: string, value: string, options?: FillOptions): Promise<void> {
    await this.applyDelay();
    const page = await this.pool.acquire();
    try {
      await page.goto(url);
      await page.fill(selector, value, options);
    } finally {
      await this.pool.release(page);
    }
  }
}

// ─── Mock Browser Page (for testing) ─────────────────────────────────────────

export class MockBrowserPage implements BrowserPage {
  readonly navigationLog: string[] = [];
  readonly clickLog: string[] = [];
  readonly fillLog: Array<{ selector: string; value: string }> = [];
  private _url = "about:blank";
  private _title = "Mock Page";

  private readonly mockContent = new Map<string, string>();
  private readonly mockAttributes = new Map<string, string>();

  setMockContent(selector: string, content: string): void {
    this.mockContent.set(selector, content);
  }

  setMockAttribute(selector: string, value: string): void {
    this.mockAttributes.set(selector, value);
  }

  async goto(url: string, _options?: NavigateOptions): Promise<void> {
    this.navigationLog.push(url);
    this._url = url;
  }

  async screenshot(_options?: ScreenshotOptions): Promise<Buffer> {
    return Buffer.from("mock-screenshot-data");
  }

  async innerText(selector: string): Promise<string> {
    return this.mockContent.get(selector) ?? `[mock text for ${selector}]`;
  }

  async innerHTML(selector: string): Promise<string> {
    return `<div>${this.mockContent.get(selector) ?? ""}</div>`;
  }

  async getAttribute(selector: string, attribute: string): Promise<string | null> {
    return this.mockAttributes.get(`${selector}[${attribute}]`) ?? null;
  }

  async click(selector: string): Promise<void> {
    this.clickLog.push(selector);
  }

  async fill(selector: string, value: string, _options?: FillOptions): Promise<void> {
    this.fillLog.push({ selector, value });
  }

  async waitForSelector(_selector: string, _options?: { timeoutMs?: number }): Promise<void> {}

  async evaluate<T = unknown>(_fn: string | ((...args: unknown[]) => T), ..._args: unknown[]): Promise<T> {
    return undefined as unknown as T;
  }

  url(): string { return this._url; }
  async title(): Promise<string> { return this._title; }
  async close(): Promise<void> {}

  clear(): void {
    this.navigationLog.length = 0;
    this.clickLog.length = 0;
    this.fillLog.length = 0;
  }
}

// ─── Mock Browser Pool ────────────────────────────────────────────────────────

export class MockBrowserPool implements BrowserPool {
  private readonly page: MockBrowserPage;

  constructor(page?: MockBrowserPage) {
    this.page = page ?? new MockBrowserPage();
  }

  async acquire(): Promise<BrowserPage> { return this.page; }
  async release(_page: BrowserPage): Promise<void> {}
  async close(): Promise<void> {}

  getMockPage(): MockBrowserPage { return this.page; }
}

// ─── Legacy helpers (kept for backward compatibility) ─────────────────────────

export { getRandomUserAgent as getRandomUserAgentLegacy };

import type { ToolContext } from "./types.js";
import type { Middleware } from "./middleware.js";

/**
 * Browser integration middleware (legacy, kept for backward compatibility).
 * For new code, use BrowserIntegration + registerIntegration().
 */
export class BrowserMiddleware implements Middleware {
  readonly order = 65;
  readonly name = "BrowserMiddleware";
  readonly tags = ["integration", "browser"];

  constructor(
    private readonly pool: BrowserPool,
    private readonly options: {
      defaultTimeoutMs?: number;
      humanLikeDelays?: boolean;
      minDelayMs?: number;
      maxDelayMs?: number;
    } = {}
  ) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    ctx.attributes.set("__browserPool__", this.pool);
    ctx.attributes.set("__browserTimeoutMs__", this.options.defaultTimeoutMs ?? 30_000);

    if (this.options.humanLikeDelays) {
      await humanDelay(this.options.minDelayMs, this.options.maxDelayMs);
    }

    return next();
  }
}

export function getBrowserPool(ctx: ToolContext): BrowserPool | undefined {
  return ctx.attributes.get("__browserPool__") as BrowserPool | undefined;
}

export async function withBrowserPage<T>(
  ctx: ToolContext,
  action: (page: BrowserPage) => Promise<T>
): Promise<T> {
  const pool = getBrowserPool(ctx);
  if (!pool) {
    throw new Error("Browser pool not available. Add BrowserMiddleware to your application.");
  }
  const page = await pool.acquire();
  try {
    return await action(page);
  } finally {
    await pool.release(page);
  }
}
