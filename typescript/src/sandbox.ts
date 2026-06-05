import type { ToolContext } from "./types.js";
import type { Middleware } from "./middleware.js";
import { mergeToolMiddlewareMeta } from "./middleware.js";
import { MCPKitError, ErrorCodes } from "./errors.js";

// ─── Timeout Utilities ────────────────────────────────────────────────────────

/**
 * Parse a duration string like "10s", "500ms", "2m" into milliseconds.
 */
export function parseDuration(duration: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(duration);
  if (!match) throw new Error(`Invalid duration format: "${duration}". Use e.g. "10s", "500ms", "2m"`);

  const value = parseFloat(match[1]);
  switch (match[2]) {
    case "ms": return value;
    case "s":  return value * 1_000;
    case "m":  return value * 60_000;
    case "h":  return value * 3_600_000;
    default:   throw new Error(`Unknown time unit: ${match[2]}`);
  }
}

/**
 * Execute a promise with a timeout.
 * Throws MCPKitError with TIMEOUT_EXCEEDED if the promise doesn't resolve in time.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  toolName: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new MCPKitError(
          ErrorCodes.TIMEOUT_EXCEEDED,
          `Tool "${toolName}" exceeded timeout of ${timeoutMs}ms`
        )
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ─── Concurrency Control ──────────────────────────────────────────────────────

/**
 * Semaphore for limiting concurrent executions.
 */
export class Semaphore {
  private count: number;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly max: number) {
    this.count = max;
  }

  async acquire(): Promise<void> {
    if (this.count > 0) {
      this.count--;
      return;
    }

    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    if (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    } else {
      this.count++;
    }
  }

  /**
   * Try to acquire without waiting. Returns false if at capacity.
   */
  tryAcquire(): boolean {
    if (this.count > 0) {
      this.count--;
      return true;
    }
    return false;
  }

  getAvailable(): number {
    return this.count;
  }
}

// ─── Idempotency Key Store ────────────────────────────────────────────────────

/**
 * In-memory idempotency key store.
 * Prevents duplicate tool executions within a time window.
 */
export class IdempotencyStore {
  private readonly cache = new Map<string, { result: unknown; expiresAt: number }>();

  /**
   * Check if a key has been seen before.
   * Returns the cached result if found, or null if this is a new request.
   */
  get(key: string): unknown | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.result;
  }

  /**
   * Store the result for an idempotency key.
   */
  set(key: string, result: unknown, ttlMs = 86_400_000): void {
    this.cache.set(key, { result, expiresAt: Date.now() + ttlMs });
  }

  /**
   * Clean up expired entries.
   */
  cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (now > entry.expiresAt) this.cache.delete(key);
    }
  }
}

// ─── Input/Output Size Validation ─────────────────────────────────────────────

/**
 * Estimate the byte size of a value (JSON serialization).
 */
export function estimateSize(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? "", "utf-8");
  } catch {
    return 0;
  }
}

// ─── Read-only Mode ───────────────────────────────────────────────────────────

/**
 * Tags that mark a tool as a write operation.
 * Tools with these tags are blocked in read-only mode.
 */
const WRITE_TAGS = new Set(["write", "mutation", "delete", "create", "update", "insert"]);

/**
 * Check if a tool is a write operation based on its tags or name.
 */
export function isWriteOperation(toolName: string, tags?: string[]): boolean {
  if (tags?.some((t) => WRITE_TAGS.has(t.toLowerCase()))) return true;
  // Heuristic: tool names starting with create/update/delete/insert/write
  return /^(create|update|delete|insert|write|remove|add|set|put|post|patch)/i.test(toolName);
}

// ─── SandboxMiddleware ────────────────────────────────────────────────────────

/**
 * Sandbox & Safety middleware.
 * Runs at order=25 (after rate limiting, before validation).
 *
 * Enforces: timeouts, concurrency limits, input/output size limits,
 * read-only mode, and idempotency.
 */
export class SandboxMiddleware implements Middleware {
  readonly order = 25;
  readonly name = "SandboxMiddleware";
  readonly tags = ["sandbox", "safety"];

  private readonly semaphores = new Map<string, Semaphore>();
  private readonly globalSemaphore?: Semaphore;
  private readonly idempotencyStore: IdempotencyStore;

  constructor(
    private readonly options: {
      /** Default timeout for all tools (e.g., "30s") */
      defaultTimeout?: string;
      /** Global max concurrent calls across all tools */
      globalMaxConcurrency?: number;
      /** Read-only mode: block all write operations */
      readOnly?: boolean;
      /** Default max input size in bytes */
      maxInputBytes?: number;
      /** Default max output size in bytes */
      maxOutputBytes?: number;
      /** Idempotency key TTL in ms (default: 24h) */
      idempotencyTtlMs?: number;
    } = {}
  ) {
    this.idempotencyStore = new IdempotencyStore();
    if (options.globalMaxConcurrency) {
      this.globalSemaphore = new Semaphore(options.globalMaxConcurrency);
    }
  }

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const { getToolMiddlewareMeta } = await import("./middleware.js");
    const fn = ctx.attributes.get("__toolFn__") as ((...args: unknown[]) => unknown) | undefined;
    const meta = fn ? getToolMiddlewareMeta(fn) : {};
    const sandboxConfig = meta.sandbox ?? {};

    // ── Read-only mode check ──────────────────────────────────────────────────
    const isReadOnly = sandboxConfig.readOnly ?? this.options.readOnly ?? false;
    if (isReadOnly && isWriteOperation(ctx.tool.name, ctx.tool.tags)) {
      throw new MCPKitError(
        ErrorCodes.READ_ONLY_VIOLATION,
        `Tool "${ctx.tool.name}" is a write operation and the server is in read-only mode`
      );
    }

    // ── Input size check ──────────────────────────────────────────────────────
    const maxInputBytes = sandboxConfig.maxInputBytes ?? this.options.maxInputBytes;
    if (maxInputBytes) {
      const inputSize = estimateSize(ctx.args);
      if (inputSize > maxInputBytes) {
        throw new MCPKitError(
          ErrorCodes.INPUT_TOO_LARGE,
          `Input for tool "${ctx.tool.name}" exceeds size limit: ${inputSize} > ${maxInputBytes} bytes`
        );
      }
    }

    // ── Idempotency check ─────────────────────────────────────────────────────
    const idempotencyKeyField = sandboxConfig.idempotencyKey;
    let idempotencyKey: string | undefined;

    if (idempotencyKeyField) {
      const keyValue = ctx.args[idempotencyKeyField];
      if (keyValue !== undefined) {
        idempotencyKey = `${ctx.tool.name}:${String(keyValue)}`;
        const cached = this.idempotencyStore.get(idempotencyKey);
        if (cached !== null) {
          // Return cached result for duplicate request
          ctx.attributes.set("__idempotent__", true);
          return cached;
        }
      }
    }

    // ── Concurrency control ───────────────────────────────────────────────────
    const maxConcurrency = sandboxConfig.maxConcurrency;
    let toolSemaphore: Semaphore | undefined;

    if (maxConcurrency) {
      if (!this.semaphores.has(ctx.tool.name)) {
        this.semaphores.set(ctx.tool.name, new Semaphore(maxConcurrency));
      }
      toolSemaphore = this.semaphores.get(ctx.tool.name)!;

      if (!toolSemaphore.tryAcquire()) {
        throw new MCPKitError(
          ErrorCodes.CONCURRENCY_EXCEEDED,
          `Tool "${ctx.tool.name}" has reached max concurrency of ${maxConcurrency}`
        );
      }
    }

    // Global concurrency
    if (this.globalSemaphore && !this.globalSemaphore.tryAcquire()) {
      toolSemaphore?.release();
      throw new MCPKitError(
        ErrorCodes.CONCURRENCY_EXCEEDED,
        `Global concurrency limit of ${this.options.globalMaxConcurrency} reached`
      );
    }

    try {
      // ── Timeout enforcement ───────────────────────────────────────────────
      const timeoutStr = sandboxConfig.timeout ?? this.options.defaultTimeout;
      let result: unknown;

      if (timeoutStr) {
        const timeoutMs = parseDuration(timeoutStr);
        result = await withTimeout(next(), timeoutMs, ctx.tool.name);
      } else {
        result = await next();
      }

      // ── Output size check ─────────────────────────────────────────────────
      const maxOutputBytes = sandboxConfig.maxOutputBytes ?? this.options.maxOutputBytes;
      if (maxOutputBytes) {
        const outputSize = estimateSize(result);
        if (outputSize > maxOutputBytes) {
          throw new MCPKitError(
            ErrorCodes.OUTPUT_TOO_LARGE,
            `Output from tool "${ctx.tool.name}" exceeds size limit: ${outputSize} > ${maxOutputBytes} bytes`
          );
        }
      }

      // Cache result for idempotency
      if (idempotencyKey) {
        this.idempotencyStore.set(idempotencyKey, result, this.options.idempotencyTtlMs);
      }

      return result;
    } finally {
      toolSemaphore?.release();
      this.globalSemaphore?.release();
    }
  }
}

// ─── @Timeout decorator ───────────────────────────────────────────────────────

/**
 * Decorator that sets a timeout for a tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Charge order" })
 * @Timeout("10s")
 * async function charge(orderId: string) { ... }
 * ```
 */
export function Timeout(duration: string) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    mergeToolMiddlewareMeta(target, {
      sandbox: { timeout: duration },
    });
  };
}

/**
 * Decorator that sets max concurrency for a tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Charge order" })
 * @MaxConcurrency(5)
 * async function charge(orderId: string) { ... }
 * ```
 */
export function MaxConcurrency(max: number) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    mergeToolMiddlewareMeta(target, {
      sandbox: { maxConcurrency: max },
    });
  };
}

/**
 * Decorator that enables idempotency for a tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Charge order" })
 * @Idempotent("order_id")
 * async function charge(orderId: string) { ... }
 * ```
 */
export function Idempotent(keyField: string) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    mergeToolMiddlewareMeta(target, {
      sandbox: { idempotencyKey: keyField },
    });
  };
}
