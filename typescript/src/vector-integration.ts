/**
 * Vector DB Integration for mcp-kit.
 *
 * Provides:
 * - Unified VectorStore interface
 * - PgVectorStore (PostgreSQL + pgvector extension)
 * - QdrantStore (@qdrant/js-client-rest)
 * - EmbeddingClient (OpenAI-compatible /embeddings endpoint)
 * - OTel Metrics for token usage
 */

import type { IntegrationModule } from "./application.js";
import { globalMetrics } from "./observability.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface VectorRecord {
  id: string;
  vector: number[];
  metadata?: Record<string, unknown>;
}

export interface SearchResult {
  id: string;
  score: number;
  metadata?: Record<string, unknown>;
}

// ─── VectorStore Interface ────────────────────────────────────────────────────

/**
 * Unified vector store interface.
 * Implemented by PgVectorStore and QdrantStore.
 */
export interface VectorStore {
  /**
   * Upsert vectors into a collection.
   */
  upsert(collection: string, vectors: VectorRecord[]): Promise<void>;

  /**
   * Search for the top-K most similar vectors.
   */
  search(
    collection: string,
    query: number[],
    topK: number,
    filter?: Record<string, unknown>
  ): Promise<SearchResult[]>;

  /**
   * Delete vectors by ID.
   */
  delete(collection: string, ids: string[]): Promise<void>;
}

// ─── PgVectorStore ────────────────────────────────────────────────────────────

export interface PgVectorConfig {
  connectionString: string;
  /** Embedding dimensions (default: 1536 for text-embedding-ada-002) */
  dimensions?: number;
}

/**
 * PostgreSQL + pgvector implementation of VectorStore.
 * Requires the pgvector extension: CREATE EXTENSION IF NOT EXISTS vector;
 */
export class PgVectorStore implements VectorStore {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private pool: any;
  private readonly dimensions: number;

  constructor(private readonly config: PgVectorConfig) {
    this.dimensions = config.dimensions ?? 1536;
  }

  async connect(): Promise<void> {
    const { Pool } = await import("pg");
    this.pool = new Pool({ connectionString: this.config.connectionString });
  }

  async disconnect(): Promise<void> {
    if (this.pool) await this.pool.end();
  }

  private async ensureTable(collection: string): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS "${collection}" (
        id TEXT PRIMARY KEY,
        vector vector(${this.dimensions}),
        metadata JSONB
      )
    `);
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS "${collection}_vector_idx"
      ON "${collection}" USING ivfflat (vector vector_cosine_ops)
    `);
  }

  async upsert(collection: string, vectors: VectorRecord[]): Promise<void> {
    await this.ensureTable(collection);
    for (const record of vectors) {
      await this.pool.query(
        `INSERT INTO "${collection}" (id, vector, metadata)
         VALUES ($1, $2::vector, $3)
         ON CONFLICT (id) DO UPDATE SET vector = EXCLUDED.vector, metadata = EXCLUDED.metadata`,
        [record.id, `[${record.vector.join(",")}]`, JSON.stringify(record.metadata ?? {})]
      );
    }
  }

  async search(
    collection: string,
    query: number[],
    topK: number,
    filter?: Record<string, unknown>
  ): Promise<SearchResult[]> {
    await this.ensureTable(collection);

    let sql = `
      SELECT id, metadata, 1 - (vector <=> $1::vector) AS score
      FROM "${collection}"
    `;
    const params: unknown[] = [`[${query.join(",")}]`];

    if (filter && Object.keys(filter).length > 0) {
      const conditions = Object.entries(filter).map(([key, value], i) => {
        params.push(value);
        return `metadata->>'${key}' = $${i + 2}`;
      });
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    sql += ` ORDER BY vector <=> $1::vector LIMIT $${params.length + 1}`;
    params.push(topK);

    const result = await this.pool.query(sql, params);
    return result.rows.map((row: { id: string; score: number; metadata: unknown }) => ({
      id: row.id,
      score: parseFloat(String(row.score)),
      metadata: row.metadata as Record<string, unknown>,
    }));
  }

  async delete(collection: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const placeholders = ids.map((_, i) => `$${i + 1}`).join(",");
    await this.pool.query(`DELETE FROM "${collection}" WHERE id IN (${placeholders})`, ids);
  }
}

// ─── QdrantStore ──────────────────────────────────────────────────────────────

export interface QdrantConfig {
  url: string;
  apiKey?: string;
  /** Embedding dimensions (default: 1536) */
  dimensions?: number;
}

/**
 * Qdrant implementation of VectorStore.
 */
export class QdrantStore implements VectorStore {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private client: any;
  private readonly dimensions: number;

  constructor(private readonly config: QdrantConfig) {
    this.dimensions = config.dimensions ?? 1536;
  }

  async connect(): Promise<void> {
    const { QdrantClient } = await import("@qdrant/js-client-rest");
    this.client = new QdrantClient({
      url: this.config.url,
      apiKey: this.config.apiKey,
    });
  }

  private async ensureCollection(collection: string): Promise<void> {
    try {
      await this.client.getCollection(collection);
    } catch {
      await this.client.createCollection(collection, {
        vectors: { size: this.dimensions, distance: "Cosine" },
      });
    }
  }

  async upsert(collection: string, vectors: VectorRecord[]): Promise<void> {
    await this.ensureCollection(collection);
    await this.client.upsert(collection, {
      wait: true,
      points: vectors.map((v) => ({
        id: v.id,
        vector: v.vector,
        payload: v.metadata ?? {},
      })),
    });
  }

  async search(
    collection: string,
    query: number[],
    topK: number,
    filter?: Record<string, unknown>
  ): Promise<SearchResult[]> {
    await this.ensureCollection(collection);

    const qdrantFilter = filter
      ? {
          must: Object.entries(filter).map(([key, value]) => ({
            key,
            match: { value },
          })),
        }
      : undefined;

    const results = await this.client.search(collection, {
      vector: query,
      limit: topK,
      filter: qdrantFilter,
      with_payload: true,
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return results.map((point: any) => ({
      id: String(point.id),
      score: point.score as number,
      metadata: point.payload as Record<string, unknown>,
    }));
  }

  async delete(collection: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.client.delete(collection, {
      wait: true,
      points: ids,
    });
  }
}

// ─── EmbeddingClient ──────────────────────────────────────────────────────────

export interface EmbeddingClientConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

/**
 * OpenAI-compatible embedding client.
 * Records token usage in OTel Metrics.
 */
export class EmbeddingClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;

  constructor(private readonly config: EmbeddingClientConfig = {}) {
    this.baseUrl = config.baseUrl ?? "https://api.openai.com/v1";
    this.apiKey = config.apiKey ?? process.env.OPENAI_API_KEY ?? "";
    this.model = config.model ?? "text-embedding-ada-002";
  }

  /**
   * Generate embeddings for a list of texts.
   * Returns an array of embedding vectors.
   */
  async embed(texts: string[]): Promise<number[][]> {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ baseURL: this.baseUrl, apiKey: this.apiKey });

    const response = await client.embeddings.create({
      model: this.model,
      input: texts,
    });

    // Record token usage in OTel Metrics
    const tokenCount = response.usage?.total_tokens ?? 0;
    if (tokenCount > 0) {
      globalMetrics.increment("mcp_llm_tokens_total", { type: "embedding", model: this.model }, tokenCount);
    }

    return response.data.map((item: { embedding: number[] }) => item.embedding);
  }
}

// ─── VectorIntegration ────────────────────────────────────────────────────────

export interface VectorIntegrationConfig {
  driver: "pgvector" | "qdrant";
  pgvector?: PgVectorConfig;
  qdrant?: QdrantConfig;
  embedding?: EmbeddingClientConfig;
}

/**
 * Vector DB integration module.
 *
 * @example
 * ```ts
 * const vector = new VectorIntegration({
 *   driver: "qdrant",
 *   qdrant: { url: "http://localhost:6333" },
 *   embedding: { apiKey: process.env.OPENAI_API_KEY },
 * });
 * app.registerIntegration(vector);
 * ```
 */
export class VectorIntegration implements IntegrationModule {
  private readonly store: PgVectorStore | QdrantStore;
  readonly embedding: EmbeddingClient;

  constructor(private readonly config: VectorIntegrationConfig) {
    if (config.driver === "pgvector") {
      if (!config.pgvector) throw new Error("VectorIntegration: pgvector config is required");
      this.store = new PgVectorStore(config.pgvector);
    } else {
      if (!config.qdrant) throw new Error("VectorIntegration: qdrant config is required");
      this.store = new QdrantStore(config.qdrant);
    }
    this.embedding = new EmbeddingClient(config.embedding);
  }

  async onInit(): Promise<void> {
    if (this.store instanceof PgVectorStore) {
      await this.store.connect();
    } else if (this.store instanceof QdrantStore) {
      await this.store.connect();
    }
  }

  async onShutdown(): Promise<void> {
    if (this.store instanceof PgVectorStore) {
      await this.store.disconnect();
    }
  }

  getStore(): VectorStore {
    return this.store;
  }

  async upsert(collection: string, vectors: VectorRecord[]): Promise<void> {
    return this.store.upsert(collection, vectors);
  }

  async search(
    collection: string,
    query: number[],
    topK: number,
    filter?: Record<string, unknown>
  ): Promise<SearchResult[]> {
    return this.store.search(collection, query, topK, filter);
  }

  async delete(collection: string, ids: string[]): Promise<void> {
    return this.store.delete(collection, ids);
  }
}

// ─── In-memory Vector Store (for testing) ────────────────────────────────────

/**
 * Simple in-memory vector store for testing.
 * Uses cosine similarity for search.
 */
export class InMemoryVectorStore implements VectorStore {
  private readonly collections = new Map<string, VectorRecord[]>();

  async upsert(collection: string, vectors: VectorRecord[]): Promise<void> {
    const existing = this.collections.get(collection) ?? [];
    for (const record of vectors) {
      const idx = existing.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        existing[idx] = record;
      } else {
        existing.push(record);
      }
    }
    this.collections.set(collection, existing);
  }

  async search(
    collection: string,
    query: number[],
    topK: number,
    filter?: Record<string, unknown>
  ): Promise<SearchResult[]> {
    const records = this.collections.get(collection) ?? [];
    const filtered = filter
      ? records.filter((r) =>
          Object.entries(filter).every(([k, v]) => r.metadata?.[k] === v)
        )
      : records;

    const scored = filtered.map((r) => ({
      id: r.id,
      score: cosineSimilarity(query, r.vector),
      metadata: r.metadata,
    }));

    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  async delete(collection: string, ids: string[]): Promise<void> {
    const existing = this.collections.get(collection) ?? [];
    this.collections.set(
      collection,
      existing.filter((r) => !ids.includes(r.id))
    );
  }

  clear(): void {
    this.collections.clear();
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
