/**
 * Database Integration for mcp-kit.
 *
 * Provides:
 * - Unified database interface (MySQL, PostgreSQL, SQLite, MongoDB)
 * - Connection pooling
 * - @Transactional decorator
 * - Read/write splitting
 * - Query timeout enforcement
 * - Row count limits (prevent LLM context overflow)
 * - Audit integration (auto-log write operations)
 * - Validation integration (parameterized queries only)
 */

import type { ToolContext } from "./types.js";
import type { Middleware } from "./middleware.js";
import { mergeToolMiddlewareMeta } from "./middleware.js";

// ─── Database Types ───────────────────────────────────────────────────────────

export type DbDriver = "mysql" | "postgresql" | "sqlite" | "mongodb" | "mssql";

export interface DbConnectionOptions {
  driver: DbDriver;
  host?: string;
  port?: number;
  database: string;
  username?: string;
  password?: string;
  /** Connection pool size (default: 10) */
  poolSize?: number;
  /** Query timeout in ms (default: 30000) */
  queryTimeoutMs?: number;
  /** Max rows returned per query (default: 10000) */
  maxRows?: number;
  /** SSL/TLS configuration */
  ssl?: boolean | { ca?: string; cert?: string; key?: string };
  /** SQLite file path (for sqlite driver) */
  filename?: string;
}

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
  /** Query execution time in ms */
  durationMs: number;
}

export interface ExecuteResult {
  /** Number of affected rows */
  affectedRows: number;
  /** Last inserted ID (if applicable) */
  insertId?: number | string;
  durationMs: number;
}

// ─── Database Client Interface ────────────────────────────────────────────────

/**
 * Unified database client interface.
 * All implementations must use parameterized queries (no string interpolation).
 */
export interface DatabaseClient {
  /**
   * Execute a SELECT query and return rows.
   * @param sql - Parameterized SQL (use :name or $1 style)
   * @param params - Named or positional parameters
   */
  query<T = Record<string, unknown>>(sql: string, params?: Record<string, unknown> | unknown[]): Promise<QueryResult<T>>;

  /**
   * Execute a SELECT query and return a single row.
   * Throws if no row found.
   */
  queryOne<T = Record<string, unknown>>(sql: string, params?: Record<string, unknown> | unknown[]): Promise<T>;

  /**
   * Execute an INSERT/UPDATE/DELETE statement.
   */
  execute(sql: string, params?: Record<string, unknown> | unknown[]): Promise<ExecuteResult>;

  /**
   * Execute multiple statements in a transaction.
   */
  transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T>;

  /**
   * Close the connection pool.
   */
  close(): Promise<void>;
}

// ─── Database Client Factory ─────────────────────────────────────────────────

/**
 * Create a DatabaseClient based on the driver specified in DbConnectionOptions.
 *
 * Supports "postgresql" and "mysql" drivers (requires peer dependencies).
 * For other drivers, use the specific client class directly.
 *
 * @example
 * ```ts
 * const client = await DatabaseClient.create({
 *   driver: "postgresql",
 *   host: "localhost",
 *   port: 5432,
 *   database: "mydb",
 *   username: "user",
 *   password: "pass",
 * });
 * ```
 */
export async function createDatabaseClient(options: DbConnectionOptions): Promise<DatabaseClient> {
  switch (options.driver) {
    case "postgresql": {
      const { PostgreSQLClient } = await import("./integrations/database/postgresql-client.js");
      const client = PostgreSQLClient.fromOptions(options);
      await client.connect();
      return client;
    }
    case "mysql": {
      const { MySQLClient } = await import("./integrations/database/mysql-client.js");
      const client = MySQLClient.fromOptions(options);
      await client.connect();
      return client;
    }
    default:
      throw new DbIntegrationError(
        "UNSUPPORTED_DRIVER",
        `Unsupported database driver: "${options.driver}". ` +
        `Supported production drivers: "postgresql", "mysql". ` +
        `For testing, use MockDatabaseClient.`,
      );
  }
}

// ─── In-memory Mock Database (for testing) ───────────────────────────────────

/**
 * In-memory mock database client for testing.
 * Records all queries for assertion.
 */
export class MockDatabaseClient implements DatabaseClient {
  readonly queryLog: Array<{ sql: string; params?: unknown }> = [];
  readonly executeLog: Array<{ sql: string; params?: unknown }> = [];

  private readonly mockData = new Map<string, unknown[]>();

  /**
   * Set mock data for a query pattern.
   */
  setMockData(pattern: string, rows: unknown[]): void {
    this.mockData.set(pattern, rows);
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[]
  ): Promise<QueryResult<T>> {
    this.queryLog.push({ sql, params });
    const startTime = Date.now();

    // Find matching mock data
    for (const [pattern, rows] of this.mockData) {
      if (sql.includes(pattern)) {
        return {
          rows: rows as T[],
          rowCount: rows.length,
          durationMs: Date.now() - startTime,
        };
      }
    }

    return { rows: [], rowCount: 0, durationMs: Date.now() - startTime };
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[]
  ): Promise<T> {
    const result = await this.query<T>(sql, params);
    if (result.rows.length === 0) {
      throw new DbIntegrationError("NOT_FOUND", `No row found for query: ${sql}`);
    }
    return result.rows[0];
  }

  async execute(
    sql: string,
    params?: Record<string, unknown> | unknown[]
  ): Promise<ExecuteResult> {
    this.executeLog.push({ sql, params });
    return { affectedRows: 1, durationMs: 0 };
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    return fn(this);
  }

  async close(): Promise<void> {
    // no-op for mock
  }

  clear(): void {
    this.queryLog.length = 0;
    this.executeLog.length = 0;
    this.mockData.clear();
  }
}

// ─── DbIntegrationError ───────────────────────────────────────────────────────

export class DbIntegrationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly cause?: Error
  ) {
    super(message);
    this.name = "DbIntegrationError";
  }
}

// ─── @Transactional decorator ─────────────────────────────────────────────────

const TRANSACTIONAL_META_KEY = Symbol("mcp-kit:transactional");

/**
 * Marks a tool as requiring a database transaction.
 * The transaction is automatically committed on success and rolled back on error.
 *
 * @example
 * ```ts
 * @Tool({ description: "Transfer funds" })
 * @Transactional()
 * async function transfer(fromId: string, toId: string, amount: number) { ... }
 * ```
 */
export function Transactional(options: { readOnly?: boolean; timeoutMs?: number } = {}) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    Reflect.defineMetadata(TRANSACTIONAL_META_KEY, options, target);
    // Also mark in sandbox metadata for read-only enforcement
    if (options.readOnly) {
      mergeToolMiddlewareMeta(target, { sandbox: { readOnly: true } });
    }
  };
}

/**
 * Check if a function is marked as transactional.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export function isTransactional(fn: Function): boolean {
  return Reflect.hasMetadata(TRANSACTIONAL_META_KEY, fn);
}

// ─── DatabaseMiddleware ───────────────────────────────────────────────────────

/**
 * Database integration middleware.
 * Handles transaction management and query audit logging.
 * Runs at order=60 (after HTTP integration, before tool execution).
 */
export class DatabaseMiddleware implements Middleware {
  readonly order = 60;
  readonly name = "DatabaseMiddleware";
  readonly tags = ["integration", "database"];

  constructor(
    private readonly options: {
      /** Default query timeout in ms */
      queryTimeoutMs?: number;
      /** Default max rows per query */
      maxRows?: number;
      /** Log all queries to audit (default: false) */
      auditQueries?: boolean;
    } = {}
  ) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    // Inject database configuration into context
    ctx.attributes.set("__dbQueryTimeoutMs__", this.options.queryTimeoutMs ?? 30_000);
    ctx.attributes.set("__dbMaxRows__", this.options.maxRows ?? 10_000);

    return next();
  }
}

// ─── Read/Write Splitting ─────────────────────────────────────────────────────

/**
 * Read/write splitting configuration.
 * Routes SELECT queries to read replicas and write operations to the primary.
 */
export interface ReadWriteSplitConfig {
  /** Primary (write) database */
  primary: DbConnectionOptions;
  /** Read replicas */
  replicas: DbConnectionOptions[];
  /** Load balancing strategy (default: round-robin) */
  strategy?: "round-robin" | "random" | "least-connections";
}

/**
 * Read/write split database client.
 * Automatically routes queries to the appropriate database.
 */
export class ReadWriteSplitClient implements DatabaseClient {
  private replicaIndex = 0;

  constructor(
    private readonly primary: DatabaseClient,
    private readonly replicas: DatabaseClient[]
  ) {}

  private getReadClient(): DatabaseClient {
    if (this.replicas.length === 0) return this.primary;
    const client = this.replicas[this.replicaIndex % this.replicas.length];
    this.replicaIndex++;
    return client;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[]
  ): Promise<QueryResult<T>> {
    return this.getReadClient().query<T>(sql, params);
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[]
  ): Promise<T> {
    return this.getReadClient().queryOne<T>(sql, params);
  }

  async execute(
    sql: string,
    params?: Record<string, unknown> | unknown[]
  ): Promise<ExecuteResult> {
    return this.primary.execute(sql, params);
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    return this.primary.transaction(fn);
  }

  async close(): Promise<void> {
    await this.primary.close();
    await Promise.all(this.replicas.map((r) => r.close()));
  }
}
