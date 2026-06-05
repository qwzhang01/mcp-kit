import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  OpenAILLMClient,
  LLMIntegration,
  MockLLMClient,
} from "../src/llm-integration.js";

// ─── Mock openai ──────────────────────────────────────────────────────────────

const mockChatCreate = vi.fn();
const mockEmbeddingsCreate = vi.fn();

vi.mock("openai", () => {
  return {
    default: vi.fn(() => ({
      chat: {
        completions: {
          create: mockChatCreate,
        },
      },
      embeddings: {
        create: mockEmbeddingsCreate,
      },
    })),
  };
});

// ─── OpenAILLMClient Tests ────────────────────────────────────────────────────

describe("OpenAILLMClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChatCreate.mockResolvedValue({
      choices: [{ message: { content: "Hello from LLM" } }],
      usage: { total_tokens: 25 },
    });
    mockEmbeddingsCreate.mockResolvedValue({
      data: [{ embedding: [0.1, 0.2, 0.3] }],
      usage: { total_tokens: 5 },
    });
  });

  describe("chat", () => {
    it("should return assistant message content", async () => {
      const client = new OpenAILLMClient({ apiKey: "test-key" });
      const result = await client.chat([{ role: "user", content: "Hello" }]);
      expect(result).toBe("Hello from LLM");
    });

    it("should pass messages to the API", async () => {
      const client = new OpenAILLMClient({ apiKey: "test-key" });
      await client.chat([
        { role: "system", content: "You are helpful" },
        { role: "user", content: "Hello" },
      ]);
      expect(mockChatCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [
            { role: "system", content: "You are helpful" },
            { role: "user", content: "Hello" },
          ],
        })
      );
    });

    it("should return parsed JSON when responseFormat is json", async () => {
      mockChatCreate.mockResolvedValue({
        choices: [{ message: { content: '{"name":"Alice","age":30}' } }],
        usage: { total_tokens: 20 },
      });

      const client = new OpenAILLMClient({ apiKey: "test-key" });
      const result = await client.chat(
        [{ role: "user", content: "Give me JSON" }],
        { responseFormat: "json" }
      );
      expect(result).toEqual({ name: "Alice", age: 30 });
    });

    it("should throw MCPKIT-INTEGR-LLM-002 on invalid JSON response", async () => {
      mockChatCreate.mockResolvedValue({
        choices: [{ message: { content: "not valid json" } }],
        usage: { total_tokens: 5 },
      });

      const client = new OpenAILLMClient({ apiKey: "test-key" });
      await expect(
        client.chat([{ role: "user", content: "test" }], { responseFormat: "json" })
      ).rejects.toThrow("MCPKIT-INTEGR-LLM-002");
    });

    it("should throw MCPKIT-INTEGR-LLM-001 after max retries", async () => {
      mockChatCreate.mockRejectedValue(new Error("503 Service Unavailable"));

      const client = new OpenAILLMClient({
        apiKey: "test-key",
        maxRetries: 0, // no retries for speed
        timeoutMs: 5000,
      });
      await expect(
        client.chat([{ role: "user", content: "test" }])
      ).rejects.toThrow("MCPKIT-INTEGR-LLM-001");
    });

    it("should use custom baseURL for compatible providers", async () => {
      const client = new OpenAILLMClient({
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKey: "test-key",
        model: "qwen-turbo",
      });
      await client.chat([{ role: "user", content: "Hello" }]);
      // Verify the OpenAI constructor was called with the custom baseURL
      const { default: OpenAI } = await import("openai");
      expect(OpenAI).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        })
      );
    });

    it("should resolve API key from environment variable", async () => {
      process.env.TEST_LLM_KEY = "env-api-key";
      const client = new OpenAILLMClient({ apiKey: "${TEST_LLM_KEY}" });
      await client.chat([{ role: "user", content: "Hello" }]);
      const { default: OpenAI } = await import("openai");
      expect(OpenAI).toHaveBeenCalledWith(
        expect.objectContaining({ apiKey: "env-api-key" })
      );
      delete process.env.TEST_LLM_KEY;
    });
  });

  describe("embed", () => {
    it("should return embedding vectors", async () => {
      const client = new OpenAILLMClient({ apiKey: "test-key" });
      const embeddings = await client.embed(["hello world"]);
      expect(embeddings).toHaveLength(1);
      expect(embeddings[0]).toEqual([0.1, 0.2, 0.3]);
    });

    it("should throw MCPKIT-INTEGR-LLM-001 on embedding failure", async () => {
      mockEmbeddingsCreate.mockRejectedValue(new Error("API error"));

      const client = new OpenAILLMClient({
        apiKey: "test-key",
        maxRetries: 0,
        timeoutMs: 5000,
      });
      await expect(client.embed(["test"])).rejects.toThrow("MCPKIT-INTEGR-LLM-001");
    });
  });
});

// ─── LLMIntegration Tests ─────────────────────────────────────────────────────

describe("LLMIntegration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChatCreate.mockResolvedValue({
      choices: [{ message: { content: "Integration response" } }],
      usage: { total_tokens: 10 },
    });
  });

  it("should initialize without throwing", async () => {
    const integration = new LLMIntegration({ apiKey: "test-key" });
    await expect(integration.onInit()).resolves.not.toThrow();
  });

  it("should shutdown without throwing", async () => {
    const integration = new LLMIntegration({ apiKey: "test-key" });
    await integration.onInit();
    await expect(integration.onShutdown()).resolves.not.toThrow();
  });

  it("should expose getClient()", () => {
    const integration = new LLMIntegration({ apiKey: "test-key" });
    expect(integration.getClient()).toBeDefined();
  });

  it("should delegate chat to the underlying client", async () => {
    const integration = new LLMIntegration({ apiKey: "test-key" });
    const result = await integration.chat([{ role: "user", content: "Hello" }]);
    expect(result).toBe("Integration response");
  });

  it("should delegate embed to the underlying client", async () => {
    mockEmbeddingsCreate.mockResolvedValue({
      data: [{ embedding: [0.1, 0.2, 0.3] }],
      usage: { total_tokens: 5 },
    });
    const integration = new LLMIntegration({ apiKey: "test-key" });
    const embeddings = await integration.embed(["hello"]);
    expect(embeddings).toHaveLength(1);
  });
});

// ─── MockLLMClient Tests ──────────────────────────────────────────────────────

describe("MockLLMClient", () => {
  it("should return configured chat response", async () => {
    const client = new MockLLMClient();
    client.setChatResponse("Custom response");
    const result = await client.chat([{ role: "user", content: "Hello" }]);
    expect(result).toBe("Custom response");
  });

  it("should return configured embed response", async () => {
    const client = new MockLLMClient();
    client.setEmbedResponse([[1, 2, 3]]);
    const result = await client.embed(["test"]);
    expect(result).toEqual([[1, 2, 3]]);
  });

  it("should return default responses", async () => {
    const client = new MockLLMClient();
    expect(await client.chat([{ role: "user", content: "Hi" }])).toBe("Mock response");
    expect(await client.embed(["test"])).toEqual([[0.1, 0.2, 0.3]]);
  });
});
