import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import type { ToolContext } from "./types.js";
import type { Middleware, MiddlewareLifecycle } from "./middleware.js";
import { mergeToolMiddlewareMeta } from "./middleware.js";

// ─── Audit Event Types ────────────────────────────────────────────────────────

/**
 * A single audit event recording a tool invocation.
 */
export interface AuditEvent {
  /** Unique event ID */
  eventId: string;
  /** Trace ID from the tool context */
  traceId: string;
  /** ISO 8601 timestamp */
  timestamp: string;
  /** Tool name */
  tool: string;
  /** User/caller identity */
  userId?: string;
  /** Tenant ID */
  tenantId?: string;
  /** Sanitized input arguments (sensitive fields masked) */
  args?: Record<string, unknown>;
  /** Sanitized result (if includeResult=true) */
  result?: unknown;
  /** Execution duration in milliseconds */
  durationMs: number;
  /** Whether the call succeeded */
  success: boolean;
  /** Error message if failed */
  error?: string;
  /** Hash of the previous event (for Merkle chain) */
  prevHash?: string;
  /** Hash of this event */
  hash?: string;
}

/**
 * Audit log level.
 */
export type AuditLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

// ─── Sensitive Field Masking ──────────────────────────────────────────────────

/**
 * Masking configuration for sensitive fields.
 */
export interface MaskingConfig {
  /** Field paths to mask (supports dot notation: "user.phone") */
  fields?: string[];
  /** Regex patterns to match field names */
  patterns?: RegExp[];
  /** Custom masking function */
  maskFn?: (value: unknown, fieldPath: string) => unknown;
}

const DEFAULT_SENSITIVE_PATTERNS = [
  /password/i,
  /secret/i,
  /token/i,
  /api[_-]?key/i,
  /credit[_-]?card/i,
  /ssn/i,
  /id[_-]?card/i,
  /phone/i,
];

/**
 * Mask sensitive fields in an object.
 */
export function maskSensitiveFields(
  obj: Record<string, unknown>,
  config: MaskingConfig = {}
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const patterns = [...DEFAULT_SENSITIVE_PATTERNS, ...(config.patterns ?? [])];

  for (const [key, value] of Object.entries(obj)) {
    const isSensitiveByName = config.fields?.includes(key) ?? false;
    const isSensitiveByPattern = patterns.some((p) => p.test(key));

    if (isSensitiveByName || isSensitiveByPattern) {
      if (config.maskFn) {
        result[key] = config.maskFn(value, key);
      } else {
        result[key] = maskValue(value);
      }
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = maskSensitiveFields(value as Record<string, unknown>, config);
    } else {
      result[key] = value;
    }
  }

  return result;
}

function maskValue(value: unknown): string {
  if (typeof value === "string") {
    if (value.length <= 4) return "****";
    return value.slice(0, 2) + "****" + value.slice(-2);
  }
  return "****";
}

// ─── Audit Sinks ─────────────────────────────────────────────────────────────

/**
 * Audit sink interface. Implement to send audit events to different destinations.
 */
export interface AuditSink {
  name: string;
  write(event: AuditEvent): void | Promise<void>;
  flush?(): void | Promise<void>;
}

/**
 * Console/stdout audit sink.
 */
export class ConsoleSink implements AuditSink {
  readonly name = "console";

  write(event: AuditEvent): void {
    console.log(JSON.stringify(event));
  }
}

/**
 * File-based audit sink. Appends JSON lines to a file.
 */
export class FileSink implements AuditSink {
  readonly name = "file";

  constructor(private readonly filePath: string) {}

  write(event: AuditEvent): void {
    appendFileSync(this.filePath, JSON.stringify(event) + "\n", "utf-8");
  }
}

/**
 * In-memory audit sink for testing.
 */
export class InMemorySink implements AuditSink {
  readonly name = "in-memory";
  readonly events: AuditEvent[] = [];

  write(event: AuditEvent): void {
    this.events.push(event);
  }

  clear(): void {
    this.events.length = 0;
  }
}

// ─── Audit Hash Chain (Non-repudiation) ──────────────────────────────────────

/**
 * Merkle hash chain for audit log integrity.
 * Each event includes the hash of the previous event, creating a tamper-evident chain.
 */
export class AuditHashChain {
  private lastHash = "genesis";

  /**
   * Compute and attach hash to an audit event.
   */
  sign(event: AuditEvent): AuditEvent {
    const signed = { ...event, prevHash: this.lastHash };
    const content = JSON.stringify({
      eventId: signed.eventId,
      traceId: signed.traceId,
      timestamp: signed.timestamp,
      tool: signed.tool,
      userId: signed.userId,
      prevHash: signed.prevHash,
    });
    signed.hash = createHash("sha256").update(content).digest("hex");
    this.lastHash = signed.hash;
    return signed;
  }

  /**
   * Verify the integrity of a chain of audit events.
   */
  static verify(events: AuditEvent[]): boolean {
    let prevHash = "genesis";
    for (const event of events) {
      if (event.prevHash !== prevHash) return false;
      const content = JSON.stringify({
        eventId: event.eventId,
        traceId: event.traceId,
        timestamp: event.timestamp,
        tool: event.tool,
        userId: event.userId,
        prevHash: event.prevHash,
      });
      const expectedHash = createHash("sha256").update(content).digest("hex");
      if (event.hash !== expectedHash) return false;
      prevHash = event.hash;
    }
    return true;
  }
}

// ─── Audit Sampling ───────────────────────────────────────────────────────────

/**
 * Sampling strategy for high-frequency tools.
 */
export interface SamplingConfig {
  /** Sampling rate (0.0 - 1.0). 1.0 = always audit, 0.1 = 10% of calls */
  rate: number;
  /** Always audit these tools regardless of sampling rate */
  alwaysAudit?: string[];
  /** Never audit these tools */
  neverAudit?: string[];
}

export function shouldSample(toolName: string, config: SamplingConfig): boolean {
  if (config.neverAudit?.includes(toolName)) return false;
  if (config.alwaysAudit?.includes(toolName)) return true;
  return Math.random() < config.rate;
}

// ─── AuditMiddleware ──────────────────────────────────────────────────────────

/**
 * Audit & Compliance middleware.
 * Runs at order=15 (after auth, before rate limiting).
 *
 * Records detailed audit events for all tool invocations.
 */
export class AuditMiddleware implements Middleware {
  readonly order = 15;
  readonly name = "AuditMiddleware";
  readonly tags = ["audit", "compliance"];

  private readonly hashChain: AuditHashChain;
  private readonly pendingFlush: Promise<void>[] = [];

  constructor(
    private readonly sinks: AuditSink[],
    private readonly options: {
      level?: AuditLevel;
      masking?: MaskingConfig;
      sampling?: SamplingConfig;
      /** Enable Merkle hash chain for non-repudiation (default: false) */
      enableHashChain?: boolean;
      /** Include result in audit log (default: false) */
      includeResult?: boolean;
      /** Include args in audit log (default: true) */
      includeArgs?: boolean;
    } = {}
  ) {
    this.hashChain = new AuditHashChain();
  }

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const { getToolMiddlewareMeta } = await import("./middleware.js");
    const fn = ctx.attributes.get("__toolFn__") as ((...args: unknown[]) => unknown) | undefined;
    const meta = fn ? getToolMiddlewareMeta(fn) : {};
    const auditConfig = meta.audit;

    // Determine if we should audit this call
    const sampling = this.options.sampling;
    if (sampling && !shouldSample(ctx.tool.name, sampling)) {
      return next();
    }

    const startTime = Date.now();
    let result: unknown;
    let error: string | undefined;
    let success = true;

    try {
      result = await next();
      return result;
    } catch (err) {
      success = false;
      error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      const durationMs = Date.now() - startTime;
      const includeArgs = auditConfig?.includeArgs ?? this.options.includeArgs ?? true;
      const includeResult = auditConfig?.includeResult ?? this.options.includeResult ?? false;
      const sensitiveFields = auditConfig?.sensitiveFields ?? [];

      // Mask sensitive fields
      const maskedArgs = includeArgs
        ? maskSensitiveFields(ctx.args, {
            ...this.options.masking,
            fields: [...(this.options.masking?.fields ?? []), ...sensitiveFields],
          })
        : undefined;

      let event: AuditEvent = {
        eventId: crypto.randomUUID(),
        traceId: ctx.traceId,
        timestamp: new Date().toISOString(),
        tool: ctx.tool.name,
        userId: ctx.user?.id,
        tenantId: ctx.user?.tenantId as string | undefined,
        args: maskedArgs,
        result: includeResult && success ? result : undefined,
        durationMs,
        success,
        error,
      };

      // Apply hash chain if enabled
      if (this.options.enableHashChain) {
        event = this.hashChain.sign(event);
      }

      // Write to all sinks
      for (const sink of this.sinks) {
        const writeResult = sink.write(event);
        if (writeResult instanceof Promise) {
          this.pendingFlush.push(writeResult);
        }
      }
    }
  }

  async onShutdown(): Promise<void> {
    // Flush all pending writes
    await Promise.allSettled(this.pendingFlush);
    for (const sink of this.sinks) {
      if (sink.flush) {
        await sink.flush();
      }
    }
  }
}

// ─── @AuditLog decorator ──────────────────────────────────────────────────────

/**
 * Decorator that configures audit logging for a tool.
 *
 * @example
 * ```ts
 * @Tool({ description: "Register user" })
 * @AuditLog({ level: "INFO", sensitiveFields: ["phone", "id_card"], includeResult: false })
 * async function registerUser(phone: string, idCard: string) { ... }
 * ```
 */
export function AuditLog(options: {
  level?: AuditLevel;
  sensitiveFields?: string[];
  includeResult?: boolean;
  includeArgs?: boolean;
} = {}) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    mergeToolMiddlewareMeta(target, {
      audit: {
        level: options.level,
        sensitiveFields: options.sensitiveFields,
        includeResult: options.includeResult,
        includeArgs: options.includeArgs,
      },
    });
  };
}
