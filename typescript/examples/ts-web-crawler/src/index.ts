/**
 * ts-web-crawler: Web Crawler MCP Server
 *
 * Tools:
 * - crawl_page: Crawl a URL and store the page content
 * - search_pages: Search crawled pages by keyword
 */

import "reflect-metadata";
import { McpApplication, Tool, Param, McpApplication as App } from "@mcp-kit/core";
import { BrowserIntegration } from "@mcp-kit/core";
import { z } from "zod";

// ─── In-memory page store (replace with DB in production) ─────────────────────

interface CrawledPage {
  url: string;
  title: string;
  content: string;
  crawledAt: string;
}

const pageStore = new Map<string, CrawledPage>();

// ─── Browser Integration ──────────────────────────────────────────────────────

const browser = new BrowserIntegration({
  poolSize: 2,
  userAgent: "Mozilla/5.0 (compatible; mcp-kit-crawler/1.0)",
  delayRange: [500, 1000],
});

// ─── Tools ────────────────────────────────────────────────────────────────────

@Tool({ description: "Crawl a web page and store its content for later search" })
async function crawl_page(
  @Param(z.string().url(), { description: "URL to crawl" }) url: string,
  @Param(z.string().optional(), { description: "CSS selector to extract specific content (optional)" })
  selector?: string
): Promise<{ url: string; title: string; contentLength: number; crawledAt: string }> {
  const pool = browser.getPool();
  const page = await pool.acquire();

  try {
    await page.navigate(url, { waitUntil: "domcontentloaded" });
    const title = await page.evaluate<string>("document.title");

    let content: string;
    if (selector) {
      content = await page.evaluate<string>(
        `document.querySelector('${selector}')?.innerText ?? ''`
      );
    } else {
      content = await page.evaluate<string>(
        "document.body?.innerText?.slice(0, 10000) ?? ''"
      );
    }

    const crawledAt = new Date().toISOString();
    pageStore.set(url, { url, title, content, crawledAt });

    return { url, title, contentLength: content.length, crawledAt };
  } finally {
    await pool.release(page);
  }
}

@Tool({ description: "Search crawled pages by keyword" })
async function search_pages(
  @Param(z.string().min(1), { description: "Keyword to search for" }) keyword: string,
  @Param(z.number().int().min(1).max(20).default(5), { description: "Max results to return" })
  limit: number = 5
): Promise<Array<{ url: string; title: string; snippet: string; crawledAt: string }>> {
  const results: Array<{ url: string; title: string; snippet: string; crawledAt: string }> = [];
  const lowerKeyword = keyword.toLowerCase();

  for (const page of pageStore.values()) {
    if (
      page.title.toLowerCase().includes(lowerKeyword) ||
      page.content.toLowerCase().includes(lowerKeyword)
    ) {
      // Extract a snippet around the keyword
      const idx = page.content.toLowerCase().indexOf(lowerKeyword);
      const start = Math.max(0, idx - 100);
      const end = Math.min(page.content.length, idx + 200);
      const snippet = idx >= 0 ? `...${page.content.slice(start, end)}...` : page.content.slice(0, 200);

      results.push({ url: page.url, title: page.title, snippet, crawledAt: page.crawledAt });
      if (results.length >= limit) break;
    }
  }

  return results;
}

// ─── Application ──────────────────────────────────────────────────────────────

const app = new McpApplication("ts-web-crawler");
app.registerIntegration(browser);
app.registerTool(crawl_page);
app.registerTool(search_pages);

await app.run();
