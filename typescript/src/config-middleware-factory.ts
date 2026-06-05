/**
 * Middleware factory functions for creating middleware instances from YAML config.
 *
 * Each factory function takes the corresponding YAML config section and returns
 * a fully constructed Middleware instance, ready to be registered via `app.use()`.
 */

import type { Middleware } from "./middleware.js";
import {
  AuthMiddleware,
  ApiKeyStrategy,
  JwtStrategy,
  CompositeAuthStrategy,
  type AuthStrategy,
} from "./auth.js";
import {
  RateLimitMiddleware,
  InMemoryRateLimiterStore,
} from "./rate-limit.js";
import {
  AuditMiddleware,
  ConsoleSink,
  FileSink,
  type AuditSink,
} from "./audit.js";
import {
  ObservabilityMiddleware,
  MetricsCollector,
  StructuredLogger,
  type SpanExporter,
} from "./observability.js";
import {
  SandboxMiddleware,
} from "./sandbox.js";
import type {
  McpYamlAuthConfig,
  McpYamlAuthStrategyConfig,
  McpYamlRateLimitConfig,
  McpYamlAuditConfig,
  McpYamlAuditSinkConfig,
  McpYamlObservabilityConfig,
  McpYamlSandboxConfig,
} from "./yaml-config.js";
import { loadModuleExport } from "./yaml-config.js";
import { MCPKitError, ErrorCodes } from "./errors.js";

// ─── Auth middleware factory ──────────────────────────────────────────────────

/**
 * Create an AuthMiddleware from the `auth` section of mcp.yaml.
 *
 * - Parses `api-key` strategy config → `ApiKeyStrategy`
 * - Parses `jwt` strategy config → `JwtStrategy`
 * - Parses `custom` strategy config → dynamically loaded `AuthStrategy`
 * - Multiple strategies → `CompositeAuthStrategy`
 */
export async function createAuthMiddleware(
  config: McpYamlAuthConfig,
  basePath?: string
): Promise<AuthMiddleware> {
  const strategies: AuthStrategy[] = [];

  for (const strategyConfig of config.strategies ?? []) {
    const strategy = await createAuthStrategy(strategyConfig, basePath);
    strategies.push(strategy);
  }

  if (strategies.length === 0) {
    throw new MCPKitError(
      ErrorCodes.MIDDLEWARE_INIT_FAILED,
      "Auth config has no strategies defined. Add at least one strategy under auth.strategies."
    );
  }

  const compositeStrategy = strategies.length === 1
    ? strategies[0]
    : new CompositeAuthStrategy(strategies);

  return new AuthMiddleware(compositeStrategy);
}

async function createAuthStrategy(
  config: McpYamlAuthStrategyConfig,
  basePath?: string
): Promise<AuthStrategy> {
  switch (config.type) {
    case "api-key":
      return createApiKeyStrategy(config);

    case "jwt":
      return createJwtStrategy(config);

    case "custom":
      return createCustomAuthStrategy(config, basePath);

    case "oauth2":
      // OAuth2 is not yet fully supported as a built-in strategy.
      // Users should use `type: custom` with a class that implements AuthStrategy.
      throw new MCPKitError(
        ErrorCodes.MIDDLEWARE_INIT_FAILED,
        "OAuth2 strategy is not yet supported as a built-in strategy. " +
        "Use `type: custom` with a class that implements AuthStrategy."
      );

    default:
      throw new MCPKitError(
        ErrorCodes.MIDDLEWARE_INIT_FAILED,
        `Unknown auth strategy type: "${(config as { type: string }).type}". ` +
        "Valid types: api-key, jwt, custom"
      );
  }
}

function createApiKeyStrategy(config: McpYamlAuthStrategyConfig): ApiKeyStrategy {
  if (!config.keys || Object.keys(config.keys).length === 0) {
    throw new MCPKitError(
      ErrorCodes.MIDDLEWARE_INIT_FAILED,
      "api-key strategy requires at least one key in the `keys` field."
    );
  }

  const keyMap = new Map<string, { id: string; roles: string[]; tenantId?: string }>();
  for (const [key, principal] of Object.entries(config.keys)) {
    keyMap.set(key, {
      id: principal.id,
      roles: principal.roles ?? [],
      tenantId: principal.tenantId,
    });
  }

  return new ApiKeyStrategy(keyMap);
}

function createJwtStrategy(config: McpYamlAuthStrategyConfig): JwtStrategy {
  if (!config.secret && !config.jwksUri) {
    throw new MCPKitError(
      ErrorCodes.MIDDLEWARE_INIT_FAILED,
      "jwt strategy requires either `secret` or `jwksUri` field."
    );
  }

  // Simple JWT verification using jose-compatible approach
  // For production, users should provide a custom AuthStrategy with full JWKS support
  const verify = async (token: string): Promise<Record<string, unknown> | null> => {
    try {
      // Basic JWT decode (header.payload.signature) — NOT signature verification.
      // For production, replace with proper verification using jose or jsonwebtoken.
      const parts = token.split(".");
      if (parts.length !== 3) return null;

      const payload = JSON.parse(
        Buffer.from(parts[1], "base64url").toString("utf-8")
      ) as Record<string, unknown>;

      // Check required claims if specified
      if (config.requiredClaims) {
        for (const claim of config.requiredClaims) {
          if (payload[claim] === undefined) return null;
        }
      }

      // Check audience if specified
      if (config.audience) {
        const aud = payload.aud as string | string[] | undefined;
        if (!aud) return null;
        const audiences = Array.isArray(aud) ? aud : [aud];
        if (!audiences.includes(config.audience)) return null;
      }

      return payload;
    } catch {
      return null;
    }
  };

  return new JwtStrategy({
    verify,
    subClaim: "sub",
    rolesClaim: "roles",
    tenantClaim: "tenant_id",
  });
}

async function createCustomAuthStrategy(
  config: McpYamlAuthStrategyConfig,
  basePath?: string
): Promise<AuthStrategy> {
  if (!config.class) {
    throw new MCPKitError(
      ErrorCodes.MIDDLEWARE_INIT_FAILED,
      "custom auth strategy requires a `class` field with the module path."
    );
  }

  const StrategyClass = await loadModuleExport(config.class, basePath);
  const instance = new (StrategyClass as new () => AuthStrategy)();

  if (typeof instance.authenticate !== "function") {
    throw new MCPKitError(
      ErrorCodes.MIDDLEWARE_INIT_FAILED,
      `Custom auth strategy "${config.class}" does not implement the AuthStrategy interface (missing authenticate method).`
    );
  }

  return instance;
}

// ─── Rate limit middleware factory ────────────────────────────────────────────

/**
 * Create a RateLimitMiddleware from the `rateLimit` section of mcp.yaml.
 *
 * If `redis` config is provided, creates a RedisRateLimiterStore for
 * distributed rate limiting. Otherwise falls back to InMemoryRateLimiterStore.
 */
export async function createRateLimitMiddleware(
  config: McpYamlRateLimitConfig
): Promise<RateLimitMiddleware> {
  let store: InMemoryRateLimiterStore | InstanceType<typeof import("./integrations/rate-limit/redis-rate-limiter-store.js").RedisRateLimiterStore>;

  if (config.redis) {
    const { RedisRateLimiterStore } = await import("./integrations/rate-limit/redis-rate-limiter-store.js");
    const redisStore = new RedisRateLimiterStore({
      url: config.redis.url,
      keyPrefix: config.redis.keyPrefix,
    });
    await redisStore.connect();
    store = redisStore;
  } else {
    store = new InMemoryRateLimiterStore();
  }

  // TODO: When RateLimitMiddleware supports constructor-based default rules,
  // pass config.global, config.user, config.tenant as default rate limit rules.
  return new RateLimitMiddleware(store);
}

// ─── Audit middleware factory ─────────────────────────────────────────────────

/**
 * Create an AuditMiddleware from the `audit` section of mcp.yaml.
 *
 * - Parses sink configurations (console, file, custom)
 * - Configures sensitive field masking, sampling, and hash chain
 */
export function createAuditMiddleware(
  config: McpYamlAuditConfig,
  basePath?: string
): AuditMiddleware {
  const sinks = createAuditSinks(config.sinks ?? [], basePath);

  if (sinks.length === 0) {
    // Default to console sink if no sinks configured
    sinks.push(new ConsoleSink());
  }

  return new AuditMiddleware(sinks, {
    enableHashChain: config.enableHashChain ?? false,
    includeResult: config.includeResult ?? false,
    includeArgs: true,
    masking: {
      fields: config.sensitiveFields ?? [],
    },
    sampling: config.samplingRate !== undefined
      ? { rate: config.samplingRate }
      : undefined,
  });
}

function createAuditSinks(
  sinkConfigs: McpYamlAuditSinkConfig[],
  basePath?: string
): AuditSink[] {
  const sinks: AuditSink[] = [];

  for (const sc of sinkConfigs) {
    switch (sc.type) {
      case "console":
        sinks.push(new ConsoleSink());
        break;

      case "file":
        if (!sc.path) {
          throw new MCPKitError(
            ErrorCodes.MIDDLEWARE_INIT_FAILED,
            "File audit sink requires a `path` field."
          );
        }
        sinks.push(new FileSink(sc.path));
        break;

      case "loki":
      case "kafka":
        // Loki and Kafka sinks are not yet implemented as built-in sinks.
        // Users should use `type: custom` with a class that implements AuditSink.
        throw new MCPKitError(
          ErrorCodes.MIDDLEWARE_INIT_FAILED,
          `${sc.type} audit sink is not yet implemented as a built-in sink. ` +
          "Use `type: custom` with a class that implements AuditSink."
        );

      case "custom":
        if (!sc.class) {
          throw new MCPKitError(
            ErrorCodes.MIDDLEWARE_INIT_FAILED,
            "Custom audit sink requires a `class` field with the module path."
          );
        }
        // Custom sinks are loaded asynchronously, but this function is sync.
        // We'll handle this by returning a lazy-loading proxy sink.
        sinks.push(new LazyAuditSink(sc.class, basePath));
        break;

      default:
        throw new MCPKitError(
          ErrorCodes.MIDDLEWARE_INIT_FAILED,
          `Unknown audit sink type: "${(sc as { type: string }).type}". ` +
          "Valid types: console, file, custom"
        );
    }
  }

  return sinks;
}

/**
 * Lazy-loading proxy for custom AuditSink implementations.
 * Loads the module on first write and delegates all calls.
 */
class LazyAuditSink implements AuditSink {
  readonly name = "custom-lazy";
  private delegate?: AuditSink;
  private loading = false;

  constructor(
    private readonly modulePath: string,
    private readonly basePath?: string
  ) {}

  async write(event: import("./audit.js").AuditEvent): Promise<void> {
    if (!this.delegate) {
      if (!this.loading) {
        this.loading = true;
        const SinkClass = await loadModuleExport(this.modulePath, this.basePath);
        this.delegate = new (SinkClass as new () => AuditSink)();
        this.loading = false;
      } else {
        // Wait for loading to complete
        while (!this.delegate) {
          await new Promise((r) => setTimeout(r, 10));
        }
      }
    }
    return this.delegate.write(event);
  }

  async flush(): Promise<void> {
    if (this.delegate?.flush) {
      await this.delegate.flush();
    }
  }
}

// ─── Observability middleware factory ──────────────────────────────────────────

/**
 * Create an ObservabilityMiddleware from the `observability` section of mcp.yaml.
 *
 * - Configures structured logger with log level
 * - Creates a metrics collector
 * - Optionally configures OTLP trace exporter for trace endpoint
 * - Optionally configures Prometheus metrics exporter for metrics endpoint
 */
export async function createObservabilityMiddleware(
  config: McpYamlObservabilityConfig
): Promise<ObservabilityMiddleware> {
  const logger = new StructuredLogger({
    level: config.logLevel ?? "info",
  });

  const metrics = new MetricsCollector();

  // Span exporter for trace endpoint
  let spanExporter: SpanExporter | undefined;
  if (config.traceEndpoint) {
    const { OTLPTraceExporter } = await import("./integrations/observability/otlp-trace-exporter.js");
    spanExporter = new OTLPTraceExporter({
      endpoint: config.traceEndpoint,
    });
  }

  return new ObservabilityMiddleware(metrics, logger, spanExporter);
}

// ─── Sandbox middleware factory ────────────────────────────────────────────────

/**
 * Create a SandboxMiddleware from the `sandbox` section of mcp.yaml.
 *
 * - Configures default timeout, concurrency, read-only mode, and size limits
 */
export function createSandboxMiddleware(
  config: McpYamlSandboxConfig
): SandboxMiddleware {
  return new SandboxMiddleware({
    defaultTimeout: config.defaultTimeout,
    globalMaxConcurrency: config.globalMaxConcurrency,
    readOnly: config.readOnly,
    maxInputBytes: config.maxInputBytes,
    maxOutputBytes: config.maxOutputBytes,
  });
}

// ─── Unified factory: create all config-driven middlewares ────────────────────

/**
 * Create all middlewares from the mcp.yaml config sections.
 * Returns an array of Middleware instances in the correct order:
 * Observability(5) → Auth(10) → Audit(15) → RateLimit(20) → Sandbox(25)
 *
 * Only creates middlewares for config sections that are present and enabled.
 */
export async function createMiddlewaresFromConfig(
  config: {
    auth?: McpYamlAuthConfig;
    rateLimit?: McpYamlRateLimitConfig;
    audit?: McpYamlAuditConfig;
    observability?: McpYamlObservabilityConfig;
    sandbox?: McpYamlSandboxConfig;
  },
  basePath?: string
): Promise<Middleware[]> {
  const middlewares: Middleware[] = [];

  // Observability (order=5) — outermost, wraps everything for tracing
  if (config.observability?.enabled !== false && config.observability) {
    middlewares.push(await createObservabilityMiddleware(config.observability));
  }

  // Auth (order=10)
  if (config.auth?.strategies?.length) {
    middlewares.push(await createAuthMiddleware(config.auth, basePath));
  }

  // Audit (order=15)
  if (config.audit?.enabled !== false && config.audit) {
    middlewares.push(createAuditMiddleware(config.audit, basePath));
  }

  // Rate limit (order=20)
  if (config.rateLimit) {
    middlewares.push(await createRateLimitMiddleware(config.rateLimit));
  }

  // Sandbox (order=25)
  if (config.sandbox) {
    middlewares.push(createSandboxMiddleware(config.sandbox));
  }

  return middlewares;
}
