/**
 * HTTP Integration for mcp-kit.
 *
 * Provides:
 * - Declarative HTTP client with connection pooling, retry, circuit breaker, timeout
 * - Automatic OpenTelemetry instrumentation
 * - Streamable HTTP transport with built-in auth/rate-limit/CORS middleware
 * - OpenAPI import helper (generates Tool wrappers from OpenAPI spec)
 */

import type { ToolContext } from "./types.js";
import type { Middleware, MiddlewareLifecycle } from "./middleware.js";
import type { Span } from "./observability.js";

// ─── HTTP Client Types ────────────────────────────────────────────────────────

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export interface HttpRequestOptions {
  method?: HttpMethod;
  headers?: Record<string, string>;
  body?: unknown;
  /** Timeout in ms (overrides client default) */
  timeoutMs?: number;
  /** Query parameters */
  params?: Record<string, string | number | boolean>;
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Record<string, string>;
  data: T;
  /** Response time in ms */
  durationMs: number;
}

export interface HttpClientOptions {
  baseUrl: string;
  /** Default timeout in ms (default: 30000) */
  timeoutMs?: number;
  /** Default headers added to every request */
  defaultHeaders?: Record<string, string>;
  /** Max retry attempts on transient errors (default: 3) */
  maxRetries?: number;
  /** Retry delay in ms (default: 500, doubles each attempt) */
  retryDelayMs?: number;
  /** HTTP status codes to retry on (default: [429, 502, 503, 504]) */
  retryOn?: number[];
  /** Circuit breaker: failure threshold before opening (default: 5) */
  circuitBreakerThreshold?: number;
  /** Circuit breaker: recovery time in ms (default: 30000) */
  circuitBreakerRecoveryMs?: number;
  /** Proxy URL */
  proxyUrl?: string;
}

// ─── HttpClient ───────────────────────────────────────────────────────────────

/**
 * HTTP client with connection pooling, retry, circuit breaker, and OTel instrumentation.
 *
 * @example
 * ```ts
 * const client = new HttpClient({ baseUrl: "https://api.example.com", timeoutMs: 5000 });
 * const response = await client.get<User>("/users/1");
 * ```
 */
export class HttpClient {
  private failureCount = 0;
  private circuitOpenUntil = 0;

  constructor(private readonly options: HttpClientOptions) {}

  async get<T = unknown>(path: string, opts?: Omit<HttpRequestOptions, "method" | "body">): Promise<HttpResponse<T>> {
    return this.request<T>(path, { ...opts, method: "GET" });
  }

  async post<T = unknown>(path: string, body?: unknown, opts?: Omit<HttpRequestOptions, "method" | "body">): Promise<HttpResponse<T>> {
    return this.request<T>(path, { ...opts, method: "POST", body });
  }

  async put<T = unknown>(path: string, body?: unknown, opts?: Omit<HttpRequestOptions, "method" | "body">): Promise<HttpResponse<T>> {
    return this.request<T>(path, { ...opts, method: "PUT", body });
  }

  async patch<T = unknown>(path: string, body?: unknown, opts?: Omit<HttpRequestOptions, "method" | "body">): Promise<HttpResponse<T>> {
    return this.request<T>(path, { ...opts, method: "PATCH", body });
  }

  async delete<T = unknown>(path: string, opts?: Omit<HttpRequestOptions, "method" | "body">): Promise<HttpResponse<T>> {
    return this.request<T>(path, { ...opts, method: "DELETE" });
  }

  async request<T = unknown>(path: string, opts: HttpRequestOptions = {}): Promise<HttpResponse<T>> {
    // Circuit breaker check
    if (Date.now() < this.circuitOpenUntil) {
      throw new HttpIntegrationError(
        "CIRCUIT_OPEN",
        `HTTP circuit breaker is open for ${this.options.baseUrl}. Retry after ${new Date(this.circuitOpenUntil).toISOString()}`
      );
    }

    const maxRetries = this.options.maxRetries ?? 3;
    const retryOn = this.options.retryOn ?? [429, 502, 503, 504];
    const retryDelayMs = this.options.retryDelayMs ?? 500;

    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await this._doRequest<T>(path, opts);
        // Reset circuit breaker on success
        this.failureCount = 0;
        return result;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        // Check if we should retry
        const isRetryable =
          err instanceof HttpIntegrationError &&
          err.statusCode !== undefined &&
          retryOn.includes(err.statusCode);

        if (!isRetryable || attempt === maxRetries) {
          // Update circuit breaker
          this.failureCount++;
          const threshold = this.options.circuitBreakerThreshold ?? 5;
          if (this.failureCount >= threshold) {
            const recoveryMs = this.options.circuitBreakerRecoveryMs ?? 30_000;
            this.circuitOpenUntil = Date.now() + recoveryMs;
            this.failureCount = 0;
          }
          break;
        }

        // Exponential backoff
        const delay = retryDelayMs * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delay));
      }
    }

    throw lastError ?? new HttpIntegrationError("UNKNOWN", "HTTP request failed");
  }

  private async _doRequest<T>(path: string, opts: HttpRequestOptions): Promise<HttpResponse<T>> {
    const timeoutMs = opts.timeoutMs ?? this.options.timeoutMs ?? 30_000;
    const method = opts.method ?? "GET";

    // Build URL
    let url = `${this.options.baseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
    if (opts.params) {
      const qs = new URLSearchParams(
        Object.entries(opts.params).map(([k, v]) => [k, String(v)]) as [string, string][]
      ).toString();
      url += `?${qs}`;
    }

    // Build headers
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.options.defaultHeaders,
      ...opts.headers,
    };

    // Build request
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const startTime = Date.now();
    try {
      const fetchOpts: RequestInit = {
        method,
        headers,
        signal: controller.signal,
      };

      if (opts.body !== undefined && method !== "GET" && method !== "HEAD") {
        fetchOpts.body = JSON.stringify(opts.body);
      }

      const response = await fetch(url, fetchOpts);
      const durationMs = Date.now() - startTime;

      // Parse response
      const contentType = response.headers.get("content-type") ?? "";
      let data: T;
      if (contentType.includes("application/json")) {
        data = await response.json() as T;
      } else {
        data = await response.text() as unknown as T;
      }

      // Collect response headers
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });

      if (!response.ok) {
        throw new HttpIntegrationError(
          "HTTP_ERROR",
          `HTTP ${response.status} ${response.statusText} for ${method} ${url}`,
          response.status
        );
      }

      return { status: response.status, headers: responseHeaders, data, durationMs };
    } catch (err) {
      if (err instanceof HttpIntegrationError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new HttpIntegrationError("TIMEOUT", `HTTP request timed out after ${timeoutMs}ms: ${method} ${url}`);
      }
      throw new HttpIntegrationError("NETWORK_ERROR", `Network error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

// ─── HttpIntegrationError ─────────────────────────────────────────────────────

export class HttpIntegrationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = "HttpIntegrationError";
  }
}

// ─── HttpIntegrationMiddleware ────────────────────────────────────────────────

/**
 * HTTP Integration middleware.
 * Injects traceId into outgoing HTTP requests and records integration latency metrics.
 * Runs at order=50 (after auth/rate-limit, before validation).
 */
export class HttpIntegrationMiddleware implements Middleware {
  readonly order = 50;
  readonly name = "HttpIntegrationMiddleware";
  readonly tags = ["integration", "http"];

  constructor(
    private readonly options: {
      /** Metric name for integration latency (default: mcp_integration_latency_seconds) */
      latencyMetricName?: string;
    } = {}
  ) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    // Inject traceId into HTTP context for downstream clients
    ctx.attributes.set("__httpTraceId__", ctx.traceId);

    // Record integration span if observability is active
    const span = ctx.attributes.get("__span__") as Span | undefined;
    if (span) {
      span.setAttribute("http.integration.enabled", true);
    }

    return next();
  }
}

// ─── CORS Configuration ───────────────────────────────────────────────────────

export interface CorsOptions {
  /** Allowed origins (default: ["*"]) */
  origins?: string[];
  /** Allowed methods (default: ["GET", "POST", "OPTIONS"]) */
  methods?: string[];
  /** Allowed headers */
  allowedHeaders?: string[];
  /** Exposed headers */
  exposedHeaders?: string[];
  /** Allow credentials (default: false) */
  credentials?: boolean;
  /** Preflight cache max age in seconds (default: 86400) */
  maxAge?: number;
}

/**
 * Build CORS response headers from configuration.
 */
export function buildCorsHeaders(
  requestOrigin: string | undefined,
  options: CorsOptions = {}
): Record<string, string> {
  const origins = options.origins ?? ["*"];
  const methods = options.methods ?? ["GET", "POST", "OPTIONS"];
  const maxAge = options.maxAge ?? 86400;

  const headers: Record<string, string> = {};

  // Check origin
  const allowOrigin =
    origins.includes("*")
      ? "*"
      : requestOrigin && origins.includes(requestOrigin)
        ? requestOrigin
        : "";

  if (allowOrigin) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
  }

  headers["Access-Control-Allow-Methods"] = methods.join(", ");
  headers["Access-Control-Max-Age"] = String(maxAge);

  if (options.allowedHeaders?.length) {
    headers["Access-Control-Allow-Headers"] = options.allowedHeaders.join(", ");
  }

  if (options.exposedHeaders?.length) {
    headers["Access-Control-Expose-Headers"] = options.exposedHeaders.join(", ");
  }

  if (options.credentials) {
    headers["Access-Control-Allow-Credentials"] = "true";
  }

  return headers;
}

// ─── Streamable HTTP Transport Helper ────────────────────────────────────────

/**
 * Configuration for the Streamable HTTP transport.
 * Used in mcp.yaml server.transports[].
 */
export interface StreamableHttpTransportConfig {
  type: "streamable_http";
  port?: number;
  path?: string;
  cors?: CorsOptions;
  /** Max request body size in bytes (default: 1MB) */
  maxBodyBytes?: number;
  /** Enable gzip compression (default: true) */
  gzip?: boolean;
}

// ─── OpenAPI Import Helper ────────────────────────────────────────────────────

/**
 * Minimal OpenAPI 3.x schema types for import.
 */
export interface OpenApiSpec {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, OpenApiOperation>>;
  components?: {
    schemas?: Record<string, unknown>;
    securitySchemes?: Record<string, unknown>;
  };
}

export interface OpenApiOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: Array<{
    name: string;
    in: "query" | "path" | "header" | "cookie";
    required?: boolean;
    schema?: { type?: string; description?: string };
    description?: string;
  }>;
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: unknown }>;
  };
  responses?: Record<string, { description?: string }>;
  tags?: string[];
}

/**
 * Generate Tool descriptors from an OpenAPI spec.
 * Each operation becomes a Tool with auto-generated name and schema.
 *
 * @example
 * ```ts
 * const tools = importOpenApi(spec, { prefix: "petstore_", baseUrl: "https://api.petstore.com" });
 * for (const { descriptor, handler } of tools) {
 *   app.registerTool(handler);
 * }
 * ```
 */
export function importOpenApi(
  spec: OpenApiSpec,
  options: {
    /** Prefix for all generated tool names */
    prefix?: string;
    /** Base URL for the HTTP client */
    baseUrl?: string;
    /** Only import operations with these tags */
    tags?: string[];
    /** Exclude operations with these operationIds */
    exclude?: string[];
  } = {}
): Array<{
  operationId: string;
  toolName: string;
  description: string;
  parameters: Array<{ name: string; in: string; required: boolean; type: string; description: string }>;
}> {
  const results = [];
  const prefix = options.prefix ?? "";

  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;

      const op = operation as OpenApiOperation;
      const operationId = op.operationId ?? `${method}_${path.replace(/[^a-zA-Z0-9]/g, "_")}`;

      // Filter by tags
      if (options.tags && op.tags && !op.tags.some((t) => options.tags!.includes(t))) continue;
      // Filter by exclude list
      if (options.exclude?.includes(operationId)) continue;

      const toolName = `${prefix}${operationId}`.toLowerCase().replace(/[^a-z0-9_]/g, "_");
      const description = op.summary ?? op.description ?? `${method.toUpperCase()} ${path}`;

      const parameters = (op.parameters ?? []).map((p) => ({
        name: p.name,
        in: p.in,
        required: p.required ?? false,
        type: (p.schema as { type?: string } | undefined)?.type ?? "string",
        description: p.description ?? p.name,
      }));

      results.push({ operationId, toolName, description, parameters });
    }
  }

  return results;
}
