/**
 * MySQL driver implementation for mcp-kit.
 *
 * Uses `mysql2` with connection pooling.
 * Loaded via dynamicRequire to avoid hard dependency.
 */

import type { DatabaseClient, QueryResult, ExecuteResult, DbConnectionOptions } from "../../db-integration.js";
import { DbIntegrationError } from "../../db-integration.js";
import { dynamicRequire } from "../../utils/dynamic-require.js";

// ─── mysql2 module type stubs ─────────────────────────────────────────────────

interface MySQLModule {
  createPool(config: MySQLPoolConfig): MySQLPool;
}

interface MySQLPoolConfig {
  uri?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  connectionLimit?: number;
  ssl?: unknown;
  waitForConnections?: boolean;
  queueLimit?: number;
}

interface MySQLPool {
  execute(sql: string, params?: unknown[]): Promise<[MySQLResultSetHeader, MySQLRowDataPacket[]]>;
  getConnection(): Promise<MySQLPoolConnection>;
  end(): Promise<void>;
}

interface MySQLPoolConnection {
  execute(sql: string, params?: unknown[]): Promise<[MySQLResultSetHeader, MySQLRowDataPacket[]]>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

interface MySQLResultSetHeader {
  affectedRows: number;
  insertId: number;
}

type MySQLRowDataPacket = Record<string, unknown>;

// ─── MySQLClient ──────────────────────────────────────────────────────────────

export interface MySQLClientOptions {
  /** MySQL connection string: mysql://user:pass@host:port/db */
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
 * MySQL database client using `mysql2` library with connection pooling.
 *
 * @example
 * ```ts
 * const client = new MySQLClient({
 *   url: "mysql://user:pass@localhost:3306/mydb",
 *   poolSize: 10,
 * });
 * await client.connect();
 *
 * const result = await client.query("SELECT * FROM users WHERE id = ?", [userId]);
 * await client.close();
 * ```
 */
export class MySQLClient implements DatabaseClient {
  private pool!: MySQLPool;
  private connected = false;

  private readonly poolConfig: MySQLPoolConfig;
  private readonly maxRows: number;

  constructor(private readonly options: MySQLClientOptions) {
    this.poolConfig = {
      uri: options.url,
      host: options.host,
      port: options.port,
      database: options.database,
      user: options.username,
      password: options.password,
      connectionLimit: options.poolSize ?? 10,
      ssl: options.ssl,
      waitForConnections: true,
      queueLimit: 0,
    };
    this.maxRows = options.maxRows ?? 10_000;
  }

  /**
   * Initialize the connection pool. Must be called before query/execute.
   */
  async connect(): Promise<void> {
    const mysql = await dynamicRequire<MySQLModule>("mysql2", "npm install mysql2");
    this.pool = mysql.createPool(this.poolConfig);
    this.connected = true;

    // Verify connectivity
    try {
      await this.pool.execute("SELECT 1");
    } catch (err) {
      this.connected = false;
      throw new DbIntegrationError(
        "CONNECTION_FAILED",
        `Failed to connect to MySQL: ${err instanceof Error ? err.message : String(err)}`,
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
      const resolvedParams = this._resolveParams(params);
      const [_header, rows] = await this.pool.execute(sql, resolvedParams);

      const resultRows = (Array.isArray(rows) ? rows : []) as T[];
      // Enforce max rows
      const limitedRows = resultRows.slice(0, this.maxRows);

      return {
        rows: limitedRows,
        rowCount: resultRows.length,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      throw new DbIntegrationError(
        "QUERY_FAILED",
        `MySQL query failed: ${err instanceof Error ? err.message : String(err)}`,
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
      const resolvedParams = this._resolveParams(params);
      const [header] = await this.pool.execute(sql, resolvedParams);

      return {
        affectedRows: header.affectedRows,
        insertId: header.insertId > 0 ? header.insertId : undefined,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      throw new DbIntegrationError(
        "EXECUTE_FAILED",
        `MySQL execute failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err : undefined,
      );
    }
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    this._ensureConnected();

    const conn = await this.pool.getConnection();

    try {
      await conn.beginTransaction();

      const txClient = new MySQLTransactionClient(conn, this.maxRows);
      const result = await fn(txClient);

      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw new DbIntegrationError(
        "TRANSACTION_FAILED",
        `MySQL transaction failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err : undefined,
      );
    } finally {
      conn.release();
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
        "MySQLClient is not connected. Call connect() first.",
      );
    }
  }

  private _resolveParams(params?: Record<string, unknown> | unknown[]): unknown[] {
    if (!params) return [];
    if (Array.isArray(params)) return params;
    // mysql2 uses ? placeholders, so convert named params to positional values
    return Object.values(params);
  }

  /**
   * Create a MySQLClient from DbConnectionOptions.
   */
  static fromOptions(options: DbConnectionOptions): MySQLClient {
    return new MySQLClient({
      url: options.host
        ? `mysql://${options.username}:${options.password}@${options.host}:${options.port ?? 3306}/${options.database}`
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

class MySQLTransactionClient implements DatabaseClient {
  constructor(
    private readonly conn: MySQLPoolConnection,
    private readonly maxRows: number,
  ) {}

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: Record<string, unknown> | unknown[],
  ): Promise<QueryResult<T>> {
    const startTime = Date.now();
    const resolvedParams = Array.isArray(params) ? params : params ? Object.values(params) : [];
    const [_header, rows] = await this.conn.execute(sql, resolvedParams);
    const resultRows = (Array.isArray(rows) ? rows : []) as T[];
    return {
      rows: resultRows.slice(0, this.maxRows),
      rowCount: resultRows.length,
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
    const resolvedParams = Array.isArray(params) ? params : params ? Object.values(params) : [];
    const [header] = await this.conn.execute(sql, resolvedParams);
    return {
      affectedRows: header.affectedRows,
      insertId: header.insertId > 0 ? header.insertId : undefined,
      durationMs: Date.now() - startTime,
    };
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    // Nested transactions not supported — just delegate
    return fn(this);
  }

  async close(): Promise<void> {
    // no-op: the connection is released by the outer transaction
  }
}
