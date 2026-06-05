/**
 * LLM Integration for mcp-kit.
 *
 * Provides:
 * - Unified LLMClient interface
 * - OpenAILLMClient (OpenAI-compatible, supports 通义/混元/vLLM via baseURL)
 * - Token usage metrics (OTel)
 * - Timeout and retry with exponential backoff
 * - Structured output (responseFormat: "json")
 * - IntegrationModule lifecycle support
 */

import type { IntegrationModule } from "./application.js";
import { globalMetrics } from "./observability.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  /** Max tokens to generate */
  maxTokens?: number;
  /** Temperature (0-2) */
  temperature?: number;
  /** Return parsed JSON object instead of string */
  responseFormat?: "text" | "json";
  /** Stop sequences */
  stop?: string[];
}

// ─── LLMClient Interface ──────────────────────────────────────────────────────

/**
 * Unified LLM client interface.
 */
export interface LLMClient {
  /**
   * Send a chat completion request.
   * Returns the assistant's reply as a string (or parsed object if responseFormat="json").
   */
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<string | object>;

  /**
   * Generate embeddings for a list of texts.
   */
  embed(texts: string[]): Promise<number[][]>;
}

// ─── OpenAILLMClient ──────────────────────────────────────────────────────────

export interface OpenAILLMClientConfig {
  /** Base URL for OpenAI-compatible API (default: https://api.openai.com/v1) */
  baseUrl?: string;
  /** API key or environment variable reference like "${LLM_API_KEY}" */
  apiKey?: string;
  /** Chat model (default: gpt-4o-mini) */
  model?: string;
  /** Embedding model (default: text-embedding-ada-002) */
  embeddingModel?: string;
  /** Request timeout in ms (default: 30000) */
  timeoutMs?: number;
  /** Max retries on timeout/5xx (default: 2) */
  maxRetries?: number;
  /** Provider name for metrics labels (default: "openai") */
  provider?: string;
}

/**
 * OpenAI-compatible LLM client.
 * Supports any provider with an OpenAI-compatible API (通义千问, 混元, vLLM, etc.)
 *
 * @example
 * ```ts
 * const llm = new OpenAILLMClient({
 *   baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
 *   apiKey: "${DASHSCOPE_API_KEY}",
 *   model: "qwen-turbo",
 * });
 * ```
 */
export class OpenAILLMClient implements LLMClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly embeddingModel: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly provider: string;

  constructor(private readonly config: OpenAILLMClientConfig = {}) {
    this.baseUrl = config.baseUrl ?? "https://api.openai.com/v1";
    this.apiKey = resolveEnvVar(config.apiKey ?? process.env.OPENAI_API_KEY ?? "");
    this.model = config.model ?? "gpt-4o-mini";
    this.embeddingModel = config.embeddingModel ?? "text-embedding-ada-002";
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.maxRetries = config.maxRetries ?? 2;
    this.provider = config.provider ?? "openai";
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<string | object> {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({
      baseURL: this.baseUrl,
      apiKey: this.apiKey,
      timeout: this.timeoutMs,
      maxRetries: this.maxRetries,
    });

    const isJson = options?.responseFormat === "json";

    let response: Awaited<ReturnType<typeof client.chat.completions.create>>;
    try {
      response = await withRetry(
        () =>
          client.chat.completions.create({
            model: this.model,
            messages,
            max_tokens: options?.maxTokens,
            temperature: options?.temperature,
            stop: options?.stop,
            response_format: isJson ? { type: "json_object" } : undefined,
          }),
        this.maxRetries,
        this.timeoutMs
      );
    } catch (err) {
      throw new Error(
        `[MCPKIT-INTEGR-LLM-001] LLM request failed after ${this.maxRetries} retries: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    // Record token usage in OTel Metrics
    const tokenCount = response.usage?.total_tokens ?? 0;
    if (tokenCount > 0) {
      globalMetrics.increment("mcp_llm_tokens_total", { provider: this.provider, model: this.model, type: "chat" }, tokenCount);
    }

    const content = response.choices[0]?.message?.content ?? "";

    if (isJson) {
      try {
        return JSON.parse(content) as object;
      } catch {
        throw new Error(`[MCPKIT-INTEGR-LLM-002] Failed to parse JSON response: ${content}`);
      }
    }

    return content;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({
      baseURL: this.baseUrl,
      apiKey: this.apiKey,
      timeout: this.timeoutMs,
      maxRetries: this.maxRetries,
    });

    let response: Awaited<ReturnType<typeof client.embeddings.create>>;
    try {
      response = await withRetry(
        () =>
          client.embeddings.create({
            model: this.embeddingModel,
            input: texts,
          }),
        this.maxRetries,
        this.timeoutMs
      );
    } catch (err) {
      throw new Error(
        `[MCPKIT-INTEGR-LLM-001] Embedding request failed after ${this.maxRetries} retries: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    // Record token usage
    const tokenCount = response.usage?.total_tokens ?? 0;
    if (tokenCount > 0) {
      globalMetrics.increment("mcp_llm_tokens_total", { provider: this.provider, model: this.embeddingModel, type: "embedding" }, tokenCount);
    }

    return response.data.map((item: { embedding: number[] }) => item.embedding);
  }
}

// ─── LLMIntegration ───────────────────────────────────────────────────────────

/**
 * LLM integration module.
 * Wraps OpenAILLMClient with IntegrationModule lifecycle.
 *
 * @example
 * ```ts
 * const llm = new LLMIntegration({
 *   baseUrl: "https://api.openai.com/v1",
 *   apiKey: "${OPENAI_API_KEY}",
 *   model: "gpt-4o",
 * });
 * app.registerIntegration(llm);
 * ```
 */
export class LLMIntegration implements IntegrationModule {
  private readonly client: OpenAILLMClient;

  constructor(config: OpenAILLMClientConfig = {}) {
    this.client = new OpenAILLMClient(config);
  }

  async onInit(): Promise<void> {
    // No persistent connection needed for HTTP-based LLM APIs
  }

  async onShutdown(): Promise<void> {
    // No cleanup needed
  }

  getClient(): LLMClient {
    return this.client;
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<string | object> {
    return this.client.chat(messages, options);
  }

  async embed(texts: string[]): Promise<number[][]> {
    return this.client.embed(texts);
  }
}

// ─── Mock LLM Client (for testing) ───────────────────────────────────────────

/**
 * Mock LLM client for testing.
 */
export class MockLLMClient implements LLMClient {
  private chatResponse: string | object = "Mock response";
  private embedResponse: number[][] = [[0.1, 0.2, 0.3]];

  setChatResponse(response: string | object): void {
    this.chatResponse = response;
  }

  setEmbedResponse(response: number[][]): void {
    this.embedResponse = response;
  }

  async chat(_messages: ChatMessage[], _options?: ChatOptions): Promise<string | object> {
    return this.chatResponse;
  }

  async embed(_texts: string[]): Promise<number[][]> {
    return this.embedResponse;
  }
}

// ─── Utilities ────────────────────────────────────────────────────────────────

/**
 * Resolve environment variable references like "${VAR_NAME}".
 */
function resolveEnvVar(value: string): string {
  const match = /^\$\{(\w+)\}$/.exec(value);
  if (match) {
    return process.env[match[1]] ?? "";
  }
  return value;
}

/**
 * Retry a function with exponential backoff.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number,
  timeoutMs: number
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs)
        ),
      ]);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        // Exponential backoff: 1s, 2s, 4s...
        await new Promise((r) => setTimeout(r, Math.pow(2, attempt) * 1000));
      }
    }
  }

  throw lastError;
}
