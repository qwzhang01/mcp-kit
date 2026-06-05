import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Mock dynamicRequire to return our mock modules ───────────────────────────

const mockQuery = vi.fn();
const mockConnect = vi.fn();
const mockEnd = vi.fn();
const mockPoolClientQuery = vi.fn();
const mockPoolClientRelease = vi.fn();

const mockPool = {
  query: mockQuery,
  connect: vi.fn().mockResolvedValue({
    query: mockPoolClientQuery,
    release: mockPoolClientRelease,
  }),
  end: mockEnd,
  totalCount: 0,
  idleCount: 1,
  waitingCount: 0,
};

const MockPGPool = vi.fn(() => mockPool);

vi.mock("../src/utils/dynamic-require.js", () => ({
  dynamicRequire: vi.fn(async (packageName: string) => {
    if (packageName === "pg") {
      return { Pool: MockPGPool };
    }
    throw new Error(`[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. Please install it: npm install ${packageName}`);
  }),
}));

// ─── PostgreSQLClient Tests ────────────────────────────────────────────────────

describe("PostgreSQLClient", () => {
  let PostgreSQLClient: typeof import("../src/integrations/database/postgresql-client.js").PostgreSQLClient;

  beforeEach(async () => {
    vi.clearAllMocks();

    // Default: all queries return SELECT 1 result (used by connect())
    mockQuery.mockResolvedValue({ rows: [{ "?column?": 1 }], rowCount: 1 });
    mockEnd.mockResolvedValue(undefined);
    mockPoolClientQuery.mockResolvedValue(undefined);
    mockPoolClientRelease.mockReturnValue(undefined);

    const mod = await import("../src/integrations/database/postgresql-client.js");
    PostgreSQLClient = mod.PostgreSQLClient;
  });

  describe("constructor", () => {
    it("should accept url-based configuration", () => {
      const client = new PostgreSQLClient({
        url: "postgresql://user:pass@localhost:5432/testdb",
      });
      expect(client).toBeDefined();
    });

    it("should accept individual connection parameters", () => {
      const client = new PostgreSQLClient({
        host: "localhost",
        port: 5432,
        database: "testdb",
        username: "user",
        password: "pass",
        poolSize: 5,
      });
      expect(client).toBeDefined();
    });
  });

  describe("connect()", () => {
    it("should create a Pool and verify with SELECT 1", async () => {
      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      expect(MockPGPool).toHaveBeenCalled();
      expect(mockQuery).toHaveBeenCalledWith("SELECT 1");
    });

    it("should throw DbIntegrationError on connection failure", async () => {
      mockQuery.mockRejectedValueOnce(new Error("Connection refused"));
      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });

      try {
        await client.connect();
        expect.unreachable("Should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect((err as { code?: string }).code).toBe("CONNECTION_FAILED");
      }
    });
  });

  describe("query()", () => {
    it("should throw if not connected", async () => {
      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      try {
        await client.query("SELECT 1");
        expect.unreachable("Should have thrown");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("NOT_CONNECTED");
      }
    });

    it("should return rows and metadata on success", async () => {
      // connect() calls pool.query("SELECT 1") first, then our test query
      // So we need to set up mock for the second call
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect() SELECT 1
        .mockResolvedValueOnce({
          rows: [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }],
          rowCount: 2,
        });

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      const result = await client.query("SELECT * FROM users");

      expect(result.rows).toHaveLength(2);
      expect(result.rowCount).toBe(2);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });

    it("should pass positional params correctly", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockResolvedValueOnce({
          rows: [{ id: 1 }],
          rowCount: 1,
        });

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      await client.query("SELECT * FROM users WHERE id = $1", [1]);

      expect(mockQuery).toHaveBeenCalledWith("SELECT * FROM users WHERE id = $1", [1]);
    });

    it("should convert named params to positional params", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockResolvedValueOnce({
          rows: [{ id: 1 }],
          rowCount: 1,
        });

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      await client.query("SELECT * FROM users WHERE id = :id AND name = :name", {
        id: 1,
        name: "Alice",
      });

      expect(mockQuery).toHaveBeenCalledWith(
        "SELECT * FROM users WHERE id = $1 AND name = $2",
        [1, "Alice"],
      );
    });

    it("should throw DbIntegrationError on query failure", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockRejectedValueOnce(new Error("syntax error"));

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();

      try {
        await client.query("INVALID SQL");
        expect.unreachable("Should have thrown");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("QUERY_FAILED");
      }
    });

    it("should enforce maxRows limit", async () => {
      const rows = Array.from({ length: 20 }, (_, i) => ({ id: i }));
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockResolvedValueOnce({ rows, rowCount: 20 });

      const client = new PostgreSQLClient({
        url: "postgresql://localhost/test",
        maxRows: 5,
      });
      await client.connect();
      const result = await client.query("SELECT * FROM big_table");

      expect(result.rows).toHaveLength(5);
    });
  });

  describe("queryOne()", () => {
    it("should return a single row", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockResolvedValueOnce({
          rows: [{ id: 1, name: "Alice" }],
          rowCount: 1,
        });

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      const row = await client.queryOne("SELECT * FROM users WHERE id = $1", [1]);

      expect(row).toEqual({ id: 1, name: "Alice" });
    });

    it("should throw NOT_FOUND when no rows returned", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();

      try {
        await client.queryOne("SELECT * FROM users WHERE id = 999");
        expect.unreachable("Should have thrown");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("NOT_FOUND");
      }
    });
  });

  describe("execute()", () => {
    it("should return affectedRows and durationMs", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockResolvedValueOnce({ rows: [], rowCount: 3 });

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      const result = await client.execute("UPDATE users SET active = true");

      expect(result.affectedRows).toBe(3);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });

    it("should throw EXECUTE_FAILED on error", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }], rowCount: 1 }) // connect()
        .mockRejectedValueOnce(new Error("constraint violation"));

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();

      try {
        await client.execute("INSERT INTO users VALUES (...)");
        expect.unreachable("Should have thrown");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("EXECUTE_FAILED");
      }
    });
  });

  describe("transaction()", () => {
    it("should wrap operations in BEGIN/COMMIT", async () => {
      mockPoolClientQuery
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // user query
        .mockResolvedValueOnce(undefined); // COMMIT

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      await client.transaction(async (tx) => {
        await tx.execute("INSERT INTO users VALUES ($1)", ["Alice"]);
      });

      expect(mockPoolClientQuery).toHaveBeenCalledWith("BEGIN");
      expect(mockPoolClientQuery).toHaveBeenCalledWith("COMMIT");
      expect(mockPoolClientRelease).toHaveBeenCalled();
    });

    it("should ROLLBACK on error", async () => {
      mockPoolClientQuery
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockRejectedValueOnce(new Error("fail")) // user query fails
        .mockResolvedValueOnce(undefined); // ROLLBACK

      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();

      try {
        await client.transaction(async (tx) => {
          await tx.execute("BAD SQL");
        });
        expect.unreachable("Should have thrown");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("TRANSACTION_FAILED");
      }

      expect(mockPoolClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockPoolClientRelease).toHaveBeenCalled();
    });
  });

  describe("close()", () => {
    it("should close the connection pool", async () => {
      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.connect();
      await client.close();
      expect(mockEnd).toHaveBeenCalled();
    });

    it("should be a no-op if not connected", async () => {
      const client = new PostgreSQLClient({ url: "postgresql://localhost/test" });
      await client.close(); // Should not throw
    });
  });

  describe("fromOptions()", () => {
    it("should create a client from DbConnectionOptions", () => {
      const client = PostgreSQLClient.fromOptions({
        host: "localhost",
        port: 5432,
        database: "testdb",
        username: "user",
        password: "pass",
        poolSize: 5,
      });
      expect(client).toBeDefined();
      expect(client).toBeInstanceOf(PostgreSQLClient);
    });
  });
});

// ─── MySQLClient Tests ────────────────────────────────────────────────────────

describe("MySQLClient", () => {
  let MySQLClient: typeof import("../src/integrations/database/mysql-client.js").MySQLClient;

  // Mock mysql2 pool for dynamicRequire
  const mockMysqlExecute = vi.fn();
  const mockMysqlEnd = vi.fn();
  const mockMysqlPool = {
    execute: mockMysqlExecute,
    end: mockMysqlEnd,
    getConnection: vi.fn(),
  };
  const MockCreatePool = vi.fn(() => mockMysqlPool);

  // Override the dynamicRequire mock for mysql2
  const originalDynamicRequireMock = vi.fn(async (packageName: string) => {
    if (packageName === "mysql2") {
      return { createPool: MockCreatePool };
    }
    throw new Error(`[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. Please install it: npm install ${packageName}`);
  });

  beforeEach(async () => {
    vi.clearAllMocks();

    // Default: connect verification (SELECT 1)
    mockMysqlExecute.mockResolvedValue([[{ 1: 1 }], []]);
    mockMysqlEnd.mockResolvedValue(undefined);

    // Re-mock dynamic-require for MySQL tests
    vi.doMock("../src/utils/dynamic-require.js", () => ({
      dynamicRequire: originalDynamicRequireMock,
    }));

    const mod = await import("../src/integrations/database/mysql-client.js");
    MySQLClient = mod.MySQLClient;
  });

  describe("constructor", () => {
    it("should accept url-based configuration", () => {
      const client = new MySQLClient({ url: "mysql://user:pass@localhost:3306/testdb" });
      expect(client).toBeDefined();
    });

    it("should accept individual connection parameters", () => {
      const client = new MySQLClient({
        host: "localhost",
        port: 3306,
        database: "testdb",
        username: "user",
        password: "pass",
      });
      expect(client).toBeDefined();
    });
  });

  describe("connect()", () => {
    it("should connect and verify with SELECT 1", async () => {
      const client = new MySQLClient({ url: "mysql://localhost/test" });
      await client.connect();
      expect(mockMysqlExecute).toHaveBeenCalledWith("SELECT 1");
    });
  });

  describe("query()", () => {
    it("should throw if not connected", async () => {
      const client = new MySQLClient({ url: "mysql://localhost/test" });
      await expect(client.query("SELECT 1")).rejects.toThrow();
    });

    it("should return rows and metadata on success", async () => {
      mockMysqlExecute
        .mockResolvedValueOnce([[{ 1: 1 }], []]) // connect() SELECT 1
        .mockResolvedValueOnce([
          [{ id: 1, name: "Alice" }],
          [{ affectedRows: 1 }],
        ]);

      const client = new MySQLClient({ url: "mysql://localhost/test" });
      await client.connect();
      const result = await client.query("SELECT * FROM users");

      expect(result.rows).toHaveLength(1);
      expect(result.rowCount).toBe(1);
    });
  });

  describe("close()", () => {
    it("should close the connection pool", async () => {
      const client = new MySQLClient({ url: "mysql://localhost/test" });
      await client.connect();
      await client.close();
      expect(mockMysqlEnd).toHaveBeenCalled();
    });
  });

  describe("fromOptions()", () => {
    it("should create a client from DbConnectionOptions", () => {
      const client = MySQLClient.fromOptions({
        host: "localhost",
        port: 3306,
        database: "testdb",
        username: "user",
        password: "pass",
      });
      expect(client).toBeDefined();
      expect(client).toBeInstanceOf(MySQLClient);
    });
  });
});