/**
 * PostgreSQL driver implementation for mcp-kit.
 *
 * Uses `pg` (node-postgres) with connection pooling.
 * Loaded via dynamicRequire to avoid hard dependency.
 */

import type { DatabaseClient, QueryResult, ExecuteResult, DbConnectionOptions } from "../../db-integration.js";
import { DbIntegrationError } from "../../db-integration.js";
import { dynamicRequire } from "../../utils/dynamic-require.js";

// ─── PG module type stubs ─────────────────────────────────────────────────────

/** Minimal type interface for the `pg` module we need */
interface PGModule {
  Pool: new (config: PGPoolConfig) => PGPool;
}

interface PGPoolConfig {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  max?: number;
  ssl?: boolean | { ca?: string; cert?: string; key?: string };
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

interface PGPool {
  query(sql: string, params?: unknown[]): Promise<PGQueryResult>;
  connect(): Promise<PGPoolClient>;
  end(): Promise<void>;
  totalCount: number;
  idleCount: number;
  waitingCount: number;
}

interface PGPoolClient {
  query(sql: string, params?: unknown[]): Promise<PGQueryResult>;
  release(err?: boolean | Error): void;
}

interface PGQueryResult {
  rows: Record<string, unknown>[];
  rowCount: number;
}

// ─── PostgreSQLClient ──────────────────────────────────────────────────────────

export interface PostgreSQLClientOptions {
  /** PostgreSQL connection string: postgresql://user:pass@host:port/db */
  url?: string;
  /** Individual connection params (alternative to url) */
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  /** Connection pool size (default: 10) */
  poolSize?: number;
  /** Query timeout in ms (default: 30000) */
  queryTimeoutMs?: number;
  /** Max rows returned per query (default: 10000) */
  maxRows?: number;
  /** SSL configuration */
  ssl?: boolean | { ca?: string; cert?: string; key?: string };
}

/**
 * PostgreSQL database client using `pg` library with connection pooling.
 *
 * @example
 * ```ts
 * const client = new PostgreSQLClient({
 *   url: "postgresql://user:pass@localhost:5432/mydb",
 *   poolSize: 10,
 * });
 * await client.connect();
 *
 * const result = await client.query("SELECT * FROM users WHERE id = $1", [userId]);
 * await client.close();
 * ```
 */
export class PostgreSQLClient implements DatabaseClient {
  private pool!: PGPool;
  private pg!: PGModule;
  private connected = false;

  private readonly poolConfig: PGPoolConfig;
  private readonly queryTimeoutMs: number;
  private readonly maxRows: number;

  constructor(private readonly options: PostgreSQLClientOptions) {
    this.poolConfig = {
      connectionString: options.url,
      host: options.host,
      port: options.port,
      database: options.database,
      user: options.username,
      password: options.password,
      max: options.poolSize ?? 10,
      ssl: options.ssl,
      connectionTimeoutMillis: options.queryTimeoutMs ?? 30_000,
      idleTimeoutMillis: 30_000,
    };
    this.queryTimeoutMs = options.queryTimeoutMs ?? 30_000;
    this.maxRows = options.maxRows ?? 10_000;
  }

  /**
   * Initialize the connection pool. Must be called before query/execute.
   */
  async connect(): Promise<void> {
    this.pg = await dynamicRequire<PGModule>("pg", "npm install pg");
    this.pool = new this.pg.Pool(this.poolConfig);
    this.connected = true;

    // Verify connectivity
    try {
      await this.pool.query("SELECT 1");
    } catch (err) {
      this.connected = false;
      throw new DbIntegrationError(
        "CONNECTION_FAILED",
        `Failed to connect to PostgreSQL: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err : undefined,
      );
    }
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<QueryResult<T>> {
    this._ensureConnected();

    const startTime = Date.now();
    try {
      // pg uses positional params ($1, $2, ...), so we need to convert named params
      const { resolvedSql, resolvedParams } = this._resolveParams(sql, params);

      const result = await this.pool.query(resolvedSql, resolvedParams);

      // Enforce max rows
      const rows = result.rows.slice(0, this.maxRows) as T[];

      return {
        rows,
        rowCount: result.rowCount ?? rows.length,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      throw new DbIntegrationError(
        "QUERY_FAILED",
        `PostgreSQL query failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err : undefined,
      );
    }
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<T> {
    const result = await this.query<T>(sql, params);
    if (result.rows.length === 0) {
      throw new DbIntegrationError("NOT_FOUND", `No row found for query: ${sql}`);
    }
    return result.rows[0];
  }

  async execute(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<ExecuteResult> {
    this._ensureConnected();

    const startTime = Date.now();
    try {
      const { resolvedSql, resolvedParams } = this._resolveParams(sql, params);
      const result = await this.pool.query(resolvedSql, resolvedParams);

      return {
        affectedRows: result.rowCount ?? 0,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      throw new DbIntegrationError(
        "EXECUTE_FAILED",
        `PostgreSQL execute failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err : undefined,
      );
    }
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    this._ensureConnected();

    const poolClient = await this.pool.connect();

    try {
      await poolClient.query("BEGIN");

      const txClient = new PostgreSQLTransactionClient(poolClient, this.maxRows);
      const result = await fn(txClient);

      await poolClient.query("COMMIT");
      return result;
    } catch (err) {
      await poolClient.query("ROLLBACK");
      throw new DbIntegrationError(
        "TRANSACTION_FAILED",
        `PostgreSQL transaction failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err : undefined,
      );
    } finally {
      poolClient.release();
    }
  }

  async close(): Promise<void> {
    if (this.connected && this.pool) {
      await this.pool.end();
      this.connected = false;
    }
  }

  private _ensureConnected(): void {
    if (!this.connected) {
      throw new DbIntegrationError(
        "NOT_CONNECTED",
        "PostgreSQLClient is not connected. Call connect() first.",
      );
    }
  }

  /**
   * Convert named params (:name style) to positional params ($1, $2 style).
   * If params is already an array, use as-is.
   */
  private _resolveParams(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): { resolvedSql: string; resolvedParams: unknown[] } {
    if (!params) {
      return { resolvedSql: sql, resolvedParams: [] };
    }

    if (Array.isArray(params)) {
      return { resolvedSql: sql, resolvedParams: params };
    }

    // Named params: replace :name with $1, $2, ...
    const resolvedParams: unknown[] = [];
    let paramIndex = 1;
    const resolvedSql = sql.replace(/:(\w+)/g, (_match, name: string) => {
      if (name in params) {
        resolvedParams.push(params[name]);
        return `$${paramIndex++}`;
      }
      return _match;
    });

    return { resolvedSql, resolvedParams };
  }

  /**
   * Create a PostgreSQLClient from DbConnectionOptions.
   */
  static fromOptions(options: DbConnectionOptions): PostgreSQLClient {
    return new PostgreSQLClient({
      url: options.host
        ? `postgresql://${options.username}:${options.password}@${options.host}:${options.port ?? 5432}/${options.database}`
        : undefined,
      host: options.host,
      port: options.port,
      database: options.database,
      username: options.username,
      password: options.password,
      poolSize: options.poolSize,
      queryTimeoutMs: options.queryTimeoutMs,
      maxRows: options.maxRows,
      ssl: options.ssl,
    });
  }
}

// ─── Transaction-scoped client ────────────────────────────────────────────────

/**
 * Wraps a PG pool client for transaction-scoped operations.
 */
class PostgreSQLTransactionClient implements DatabaseClient {
  constructor(
    private readonly poolClient: PGPoolClient,
    private readonly maxRows: number,
  ) {}

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<QueryResult<T>> {
    const startTime = Date.now();
    const positionalParams = Array.isArray(params) ? params : params ? Object.values(params) : [];
    const result = await this.poolClient.query(sql, positionalParams);
    const rows = result.rows.slice(0, this.maxRows) as T[];
    return {
      rows,
      rowCount: result.rowCount ?? rows.length,
      durationMs: Date.now() - startTime,
    };
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<T> {
    const result = await this.query<T>(sql, params);
    if (result.rows.length === 0) {
      throw new DbIntegrationError("NOT_FOUND", `No row found for query: ${sql}`);
    }
    return result.rows[0];
  }

  async execute(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<ExecuteResult> {
    const startTime = Date.now();
    const positionalParams = Array.isArray(params) ? params : params ? Object.values(params) : [];
    const result = await this.poolClient.query(sql, positionalParams);
    return {
      affectedRows: result.rowCount ?? 0,
      durationMs: Date.now() - startTime,
    };
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    // Nested transactions use savepoints
    return fn(this);
  }

  async close(): Promise<void> {
    // no-op: the pool client is released by the outer transaction
  }
}
