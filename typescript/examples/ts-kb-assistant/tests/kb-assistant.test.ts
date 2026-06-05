import { describe, it, expect } from "vitest";
import { InMemoryVectorStore, MockLLMClient } from "@mcp-kit/core";

describe("ts-kb-assistant", () => {
  it("should upsert and search document chunks", async () => {
    const store = new InMemoryVectorStore();

    await store.upsert("docs", [
      { id: "doc1_chunk_0", vector: [1, 0, 0], metadata: { filePath: "/data/doc1.txt", chunk: "TypeScript is a typed superset of JavaScript" } },
      { id: "doc1_chunk_1", vector: [0.9, 0.1, 0], metadata: { filePath: "/data/doc1.txt", chunk: "It compiles to plain JavaScript" } },
      { id: "doc2_chunk_0", vector: [0, 1, 0], metadata: { filePath: "/data/doc2.txt", chunk: "Python is a dynamic language" } },
    ]);

    const results = await store.search("docs", [1, 0, 0], 2);
    expect(results).toHaveLength(2);
    expect(results[0].metadata?.filePath).toBe("/data/doc1.txt");
  });

  it("should filter search results by metadata", async () => {
    const store = new InMemoryVectorStore();

    await store.upsert("docs", [
      { id: "1", vector: [1, 0, 0], metadata: { category: "tech", chunk: "TypeScript" } },
      { id: "2", vector: [0.9, 0.1, 0], metadata: { category: "news", chunk: "Breaking news" } },
    ]);

    const results = await store.search("docs", [1, 0, 0], 5, { category: "tech" });
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("1");
  });

  it("should return empty answer when no documents found", async () => {
    const store = new InMemoryVectorStore();
    const results = await store.search("empty-collection", [1, 0, 0], 3);
    expect(results).toHaveLength(0);
  });

  it("should use MockLLMClient for summarization", async () => {
    const llm = new MockLLMClient();
    llm.setChatResponse("TypeScript is a typed superset of JavaScript that compiles to plain JS.");

    const answer = await llm.chat([
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "What is TypeScript?" },
    ]);

    expect(answer).toBe("TypeScript is a typed superset of JavaScript that compiles to plain JS.");
  });

  it("should chunk document content correctly", () => {
    const content = "A".repeat(1200);
    const chunkSize = 500;
    const chunks: string[] = [];
    for (let i = 0; i < content.length; i += chunkSize) {
      chunks.push(content.slice(i, i + chunkSize));
    }
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(500);
    expect(chunks[2]).toHaveLength(200);
  });
});
