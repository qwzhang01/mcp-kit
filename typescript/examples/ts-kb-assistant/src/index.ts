/**
 * ts-kb-assistant: Knowledge Base Assistant MCP Server
 *
 * Tools:
 * - ingest_document: Read a file, generate embeddings, store in VectorStore
 * - search_knowledge: Vector search + LLM summarization
 */

import "reflect-metadata";
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import {
  VectorIntegration,
  LLMIntegration,
  FileSystemIntegration,
  InMemoryVectorStore,
  MockLLMClient,
} from "@mcp-kit/core";
import { z } from "zod";

// ─── Integrations ─────────────────────────────────────────────────────────────

// Use in-memory implementations for demo (replace with real services in production)
const vectorStore = new InMemoryVectorStore();
const llmClient = new MockLLMClient();

const fsIntegration = new FileSystemIntegration({
  allowedRoots: [process.env.KB_ROOT ?? process.cwd()],
});

// ─── Tools ────────────────────────────────────────────────────────────────────

@Tool({ description: "Ingest a document into the knowledge base" })
async function ingest_document(
  @Param(z.string(), { description: "Absolute path to the document file" }) filePath: string,
  @Param(z.string().default("default"), { description: "Collection name to store in" })
  collection: string = "default"
): Promise<{ id: string; title: string; chunks: number }> {
  // Read file
  const result = await fsIntegration.read(filePath);

  // Split into chunks (simple 500-char chunks)
  const chunkSize = 500;
  const chunks: string[] = [];
  for (let i = 0; i < result.content.length; i += chunkSize) {
    chunks.push(result.content.slice(i, i + chunkSize));
  }

  // Generate mock embeddings (in production, use EmbeddingClient)
  const docId = `doc_${Date.now()}`;
  const vectors = chunks.map((chunk, i) => ({
    id: `${docId}_chunk_${i}`,
    // Mock embedding: random vector of dimension 3 (use real embeddings in production)
    vector: [Math.random(), Math.random(), Math.random()],
    metadata: { filePath, chunk, chunkIndex: i, docId },
  }));

  await vectorStore.upsert(collection, vectors);

  return { id: docId, title: filePath.split("/").pop() ?? filePath, chunks: chunks.length };
}

@Tool({ description: "Search the knowledge base and get an AI-generated answer" })
async function search_knowledge(
  @Param(z.string().min(1), { description: "Question or search query" }) query: string,
  @Param(z.string().default("default"), { description: "Collection to search in" })
  collection: string = "default",
  @Param(z.number().int().min(1).max(10).default(3), { description: "Number of chunks to retrieve" })
  topK: number = 3
): Promise<{ answer: string; sources: Array<{ filePath: string; snippet: string }> }> {
  // Generate mock query embedding
  const queryVector = [Math.random(), Math.random(), Math.random()];

  // Vector search
  const results = await vectorStore.search(collection, queryVector, topK);

  if (results.length === 0) {
    return { answer: "No relevant documents found in the knowledge base.", sources: [] };
  }

  // Build context from retrieved chunks
  const context = results
    .map((r, i) => `[${i + 1}] ${String(r.metadata?.chunk ?? "")}`)
    .join("\n\n");

  // LLM summarization
  llmClient.setChatResponse(
    `Based on the retrieved documents, here is the answer to "${query}":\n\n${context.slice(0, 500)}...`
  );

  const answer = await llmClient.chat([
    { role: "system", content: "You are a helpful knowledge base assistant. Answer based on the provided context." },
    { role: "user", content: `Context:\n${context}\n\nQuestion: ${query}` },
  ]);

  const sources = results.map((r) => ({
    filePath: String(r.metadata?.filePath ?? ""),
    snippet: String(r.metadata?.chunk ?? "").slice(0, 200),
  }));

  return { answer: String(answer), sources };
}

// ─── Application ──────────────────────────────────────────────────────────────

const app = new McpApplication("ts-kb-assistant");
app.registerIntegration(fsIntegration);
app.registerTool(ingest_document);
app.registerTool(search_knowledge);

await app.run();
