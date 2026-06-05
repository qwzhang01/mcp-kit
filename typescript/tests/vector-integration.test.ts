import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  InMemoryVectorStore,
  VectorIntegration,
  PgVectorStore,
  QdrantStore,
  EmbeddingClient,
} from "../src/vector-integration.js";
import type { VectorRecord } from "../src/vector-integration.js";

// ─── Mock pg ──────────────────────────────────────────────────────────────────

vi.mock("pg", () => {
  const rows: Record<string, unknown[]> = {};

  const mockPool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      // Simplified mock: just return empty rows for most queries
      if (sql.includes("SELECT")) {
        return { rows: [] };
      }
      return { rows: [], rowCount: 0 };
    }),
    end: vi.fn().mockResolvedValue(undefined),
  };

  return { Pool: vi.fn(() => mockPool) };
});

// ─── Mock @qdrant/js-client-rest ──────────────────────────────────────────────

vi.mock("@qdrant/js-client-rest", () => {
  const mockClient = {
    getCollection: vi.fn().mockResolvedValue({}),
    createCollection: vi.fn().mockResolvedValue({}),
    upsert: vi.fn().mockResolvedValue({}),
    search: vi.fn().mockResolvedValue([
      { id: "1", score: 0.95, payload: { title: "foo" } },
      { id: "2", score: 0.87, payload: { title: "bar" } },
    ]),
    delete: vi.fn().mockResolvedValue({}),
  };

  return { QdrantClient: vi.fn(() => mockClient) };
});

// ─── Mock openai ──────────────────────────────────────────────────────────────

vi.mock("openai", () => {
  const mockClient = {
    embeddings: {
      create: vi.fn().mockResolvedValue({
        data: [
          { embedding: [0.1, 0.2, 0.3] },
          { embedding: [0.4, 0.5, 0.6] },
        ],
        usage: { total_tokens: 10 },
      }),
    },
  };

  return { default: vi.fn(() => mockClient) };
});

// ─── InMemoryVectorStore Tests ────────────────────────────────────────────────

describe("InMemoryVectorStore", () => {
  let store: InMemoryVectorStore;

  beforeEach(() => {
    store = new InMemoryVectorStore();
  });

  it("should upsert and retrieve vectors", async () => {
    await store.upsert("docs", [
      { id: "1", vector: [1, 0, 0], metadata: { title: "foo" } },
      { id: "2", vector: [0, 1, 0], metadata: { title: "bar" } },
    ]);

    const results = await store.search("docs", [1, 0, 0], 2);
    expect(results).toHaveLength(2);
    expect(results[0].id).toBe("1");
    expect(results[0].score).toBeCloseTo(1.0);
  });

  it("should update existing vector on upsert", async () => {
    await store.upsert("docs", [{ id: "1", vector: [1, 0, 0], metadata: { title: "old" } }]);
    await store.upsert("docs", [{ id: "1", vector: [1, 0, 0], metadata: { title: "new" } }]);

    const results = await store.search("docs", [1, 0, 0], 1);
    expect(results[0].metadata?.title).toBe("new");
  });

  it("should return top-K results", async () => {
    await store.upsert("docs", [
      { id: "1", vector: [1, 0, 0] },
      { id: "2", vector: [0.9, 0.1, 0] },
      { id: "3", vector: [0, 1, 0] },
    ]);

    const results = await store.search("docs", [1, 0, 0], 2);
    expect(results).toHaveLength(2);
  });

  it("should filter by metadata", async () => {
    await store.upsert("docs", [
      { id: "1", vector: [1, 0, 0], metadata: { category: "tech" } },
      { id: "2", vector: [0.9, 0.1, 0], metadata: { category: "news" } },
    ]);

    const results = await store.search("docs", [1, 0, 0], 5, { category: "tech" });
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("1");
  });

  it("should delete vectors by ID", async () => {
    await store.upsert("docs", [
      { id: "1", vector: [1, 0, 0] },
      { id: "2", vector: [0, 1, 0] },
    ]);

    await store.delete("docs", ["1"]);
    const results = await store.search("docs", [1, 0, 0], 5);
    expect(results.find((r) => r.id === "1")).toBeUndefined();
    expect(results.find((r) => r.id === "2")).toBeDefined();
  });

  it("should return empty results for unknown collection", async () => {
    const results = await store.search("unknown", [1, 0, 0], 5);
    expect(results).toHaveLength(0);
  });

  it("should clear all collections", async () => {
    await store.upsert("docs", [{ id: "1", vector: [1, 0, 0] }]);
    store.clear();
    const results = await store.search("docs", [1, 0, 0], 5);
    expect(results).toHaveLength(0);
  });
});

// ─── PgVectorStore Tests ──────────────────────────────────────────────────────

describe("PgVectorStore", () => {
  it("should connect without throwing", async () => {
    const store = new PgVectorStore({ connectionString: "postgresql://localhost/test" });
    await expect(store.connect()).resolves.not.toThrow();
  });

  it("should upsert vectors", async () => {
    const store = new PgVectorStore({ connectionString: "postgresql://localhost/test" });
    await store.connect();
    await expect(
      store.upsert("docs", [{ id: "1", vector: [0.1, 0.2, 0.3], metadata: { title: "foo" } }])
    ).resolves.not.toThrow();
  });

  it("should search vectors", async () => {
    const store = new PgVectorStore({ connectionString: "postgresql://localhost/test" });
    await store.connect();
    const results = await store.search("docs", [0.1, 0.2, 0.3], 5);
    expect(Array.isArray(results)).toBe(true);
  });

  it("should delete vectors", async () => {
    const store = new PgVectorStore({ connectionString: "postgresql://localhost/test" });
    await store.connect();
    await expect(store.delete("docs", ["1", "2"])).resolves.not.toThrow();
  });

  it("should disconnect without throwing", async () => {
    const store = new PgVectorStore({ connectionString: "postgresql://localhost/test" });
    await store.connect();
    await expect(store.disconnect()).resolves.not.toThrow();
  });
});

// ─── QdrantStore Tests ────────────────────────────────────────────────────────

describe("QdrantStore", () => {
  it("should connect without throwing", async () => {
    const store = new QdrantStore({ url: "http://localhost:6333" });
    await expect(store.connect()).resolves.not.toThrow();
  });

  it("should upsert vectors", async () => {
    const store = new QdrantStore({ url: "http://localhost:6333" });
    await store.connect();
    await expect(
      store.upsert("docs", [{ id: "1", vector: [0.1, 0.2, 0.3], metadata: { title: "foo" } }])
    ).resolves.not.toThrow();
  });

  it("should search and map ScoredPoint to SearchResult", async () => {
    const store = new QdrantStore({ url: "http://localhost:6333" });
    await store.connect();
    const results = await store.search("docs", [0.1, 0.2, 0.3], 5);
    expect(results).toHaveLength(2);
    expect(results[0].id).toBe("1");
    expect(results[0].score).toBe(0.95);
    expect(results[0].metadata?.title).toBe("foo");
  });

  it("should delete vectors", async () => {
    const store = new QdrantStore({ url: "http://localhost:6333" });
    await store.connect();
    await expect(store.delete("docs", ["1", "2"])).resolves.not.toThrow();
  });
});

// ─── EmbeddingClient Tests ────────────────────────────────────────────────────

describe("EmbeddingClient", () => {
  it("should return embedding vectors for input texts", async () => {
    const client = new EmbeddingClient({ apiKey: "test-key" });
    const embeddings = await client.embed(["hello world", "foo bar"]);
    expect(embeddings).toHaveLength(2);
    expect(embeddings[0]).toEqual([0.1, 0.2, 0.3]);
    expect(embeddings[1]).toEqual([0.4, 0.5, 0.6]);
  });
});

// ─── VectorIntegration Tests ──────────────────────────────────────────────────

describe("VectorIntegration", () => {
  it("should throw if pgvector config is missing", () => {
    expect(() => new VectorIntegration({ driver: "pgvector" } as never)).toThrow(
      "pgvector config is required"
    );
  });

  it("should throw if qdrant config is missing", () => {
    expect(() => new VectorIntegration({ driver: "qdrant" } as never)).toThrow(
      "qdrant config is required"
    );
  });

  it("should use PgVectorStore when driver is pgvector", () => {
    const integration = new VectorIntegration({
      driver: "pgvector",
      pgvector: { connectionString: "postgresql://localhost/test" },
    });
    expect(integration.getStore()).toBeInstanceOf(PgVectorStore);
  });

  it("should use QdrantStore when driver is qdrant", () => {
    const integration = new VectorIntegration({
      driver: "qdrant",
      qdrant: { url: "http://localhost:6333" },
    });
    expect(integration.getStore()).toBeInstanceOf(QdrantStore);
  });

  it("should initialize on onInit", async () => {
    const integration = new VectorIntegration({
      driver: "qdrant",
      qdrant: { url: "http://localhost:6333" },
    });
    await expect(integration.onInit()).resolves.not.toThrow();
  });

  it("should shutdown on onShutdown", async () => {
    const integration = new VectorIntegration({
      driver: "pgvector",
      pgvector: { connectionString: "postgresql://localhost/test" },
    });
    await integration.onInit();
    await expect(integration.onShutdown()).resolves.not.toThrow();
  });
});
