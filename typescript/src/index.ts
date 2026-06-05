/**
 * @mcp-kit/core - TypeScript framework for building MCP servers
 *
 * @example
 * ```ts
 * import "reflect-metadata";
 * import { McpApplication, Tool, Param } from "@mcp-kit/core";
 * import { z } from "zod";
 *
 * @Tool({ description: "Echo a message back" })
 * async function echo(@Param(z.string().min(1), { description: "Message to echo" }) msg: string) {
 *   return `echo: ${msg}`;
 * }
 *
 * const app = new McpApplication("hello-world");
 * app.registerTool(echo);
 * await app.run();
 * ```
 */

// Must be imported first to set up reflect-metadata
import "reflect-metadata";

export { MCPKitError, ErrorCodes, toJSONRPCError } from "./errors.js";
export type { ErrorCode } from "./errors.js";

export {
  createToolContext,
} from "./types.js";
export type { ToolDescriptor, ToolContext, UserPrincipal } from "./types.js";

export {
  Tool,
  Param,
  Inject,
  buildToolDescriptor,
  getInjectableParams,
  isToolFunction,
  toSnakeCase,
  paramSchemaRegistry,
} from "./decorators.js";
export type { ToolOptions, ParamOptions } from "./decorators.js";

export {
  McpTools,
  McpTool,
  McpParam,
  McpInject,
  isToolsClass,
  TOOLS_CLASS_META_KEY,
} from "./class-decorators.js";

export {
  SimpleContainer,
  getGlobalContainer,
  resetGlobalContainer,
  Component,
} from "./container.js";
export type { Container, Token } from "./container.js";

export {
  MiddlewarePipeline,
  MiddlewareRegistry,
  ValidationMiddleware,
  getToolMiddlewareMeta,
  mergeToolMiddlewareMeta,
  TOOL_MIDDLEWARE_META_KEY,
} from "./middleware.js";
export type {
  Middleware,
  MiddlewareLifecycle,
  MiddlewareMetadata,
  ToolMiddlewareMeta,
} from "./middleware.js";

export { McpApplication } from "./application.js";
export type { McpApplicationOptions } from "./application.js";

export { DevToolsManager, NOOP_DEVTOOLS } from "./devtools.js";
export type {
  DevToolsOptions,
  DevToolsSnapshot,
  ToolCallMetric,
} from "./devtools.js";

export { McpTestContext } from "./testing.js";

export { loadModuleExport } from "./yaml-config.js";
export type {
  McpYamlConfig,
  McpYamlAppConfig,
  McpYamlServerConfig,
  McpYamlToolEntry,
  McpYamlMiddlewareEntry,
  McpYamlContainerEntry,
  // Module 5-10 config types
  McpYamlAuthConfig,
  McpYamlAuthStrategyConfig,
  McpYamlRateLimitConfig,
  McpYamlAuditConfig,
  McpYamlAuditSinkConfig,
  McpYamlObservabilityConfig,
  McpYamlSandboxConfig,
  // Transport config types
  TransportConfigShorthand,
  ResolvedTransportConfig,
  McpYamlStreamableHttpTransportConfig,
  McpYamlSseTransportConfig,
  McpYamlCorsConfig,
} from "./yaml-config.js";
export { resolveTransportConfigs } from "./yaml-config.js";

// ─── Module 5: Authentication & Authorization ─────────────────────────────────
export {
  ApiKeyStrategy,
  JwtStrategy,
  CompositeAuthStrategy,
  RbacPolicy,
  ScopePolicy,
  AbacPolicy,
  AuthMiddleware,
  RequireAuth,
  extractTenantContext,
} from "./auth.js";
export type {
  AuthStrategy,
  AuthorizationPolicy,
  AuthRequirement,
  IncomingRequest,
  PolicyDecision,
  AuthDecision,
  RequireAuthOptions,
  TenantContext,
} from "./auth.js";

// ─── Module 6: Rate Limiting & Quota ─────────────────────────────────────────
export {
  TokenBucket,
  LeakyBucket,
  SlidingWindowCounter,
  InMemoryRateLimiterStore,
  CircuitBreaker,
  RateLimitMiddleware,
  RateLimit,
  Quota,
} from "./rate-limit.js";
export type {
  RateLimitRule,
  QuotaRule,
  RateLimitScope,
  RateLimitAlgorithm,
  CircuitState,
} from "./rate-limit.js";

// ─── Module 7: Validation & Schema ───────────────────────────────────────────
export {
  Constraints,
  I18nMessageResolver,
  ValidatorRegistry,
  EnhancedValidationMiddleware,
  globalValidatorRegistry,
  Validator,
  deprecated,
  backwardCompatible,
} from "./validation.js";
export type {
  ValidationIssue,
  ValidationResult,
  ValidationSeverity,
  ValidationContext,
  CustomValidatorFn,
  SupportedLocale,
  MessageCatalog,
} from "./validation.js";

// ─── Module 8: Audit & Compliance ────────────────────────────────────────────
export {
  AuditMiddleware,
  AuditHashChain,
  ConsoleSink,
  FileSink,
  InMemorySink,
  maskSensitiveFields,
  shouldSample,
  AuditLog,
} from "./audit.js";
export type {
  AuditEvent,
  AuditLevel,
  AuditSink,
  MaskingConfig,
  SamplingConfig,
} from "./audit.js";

// ─── Module 9: Observability ──────────────────────────────────────────────────
export {
  ObservabilityMiddleware,
  MetricsCollector,
  StructuredLogger,
  HealthCheckRegistry,
  InMemorySpan,
  MetricNames,
  globalMetrics,
  globalHealthChecks,
} from "./observability.js";
export type {
  Span,
  SpanStatus,
  SpanExporter,
  MetricPoint,
  MetricType,
  MetricExporter,
  LogLevel,
  LogEntry,
  HealthStatus,
  HealthCheckResult,
} from "./observability.js";

// ─── Module 10: Sandbox & Safety ─────────────────────────────────────────────
export {
  SandboxMiddleware,
  Semaphore,
  IdempotencyStore,
  parseDuration,
  withTimeout,
  estimateSize,
  isWriteOperation,
  Timeout,
  MaxConcurrency,
  Idempotent,
} from "./sandbox.js";

// ─── Module 11: HTTP Integration ─────────────────────────────────────────────
export {
  HttpClient,
  HttpIntegrationError,
  HttpIntegrationMiddleware,
  buildCorsHeaders,
  importOpenApi,
} from "./http-integration.js";
export type {
  HttpMethod,
  HttpRequestOptions,
  HttpResponse,
  HttpClientOptions,
  CorsOptions,
  StreamableHttpTransportConfig,
  OpenApiSpec,
  OpenApiOperation,
} from "./http-integration.js";

// ─── Module 12: Database Integration ─────────────────────────────────────────
export {
  MockDatabaseClient,
  DbIntegrationError,
  DatabaseMiddleware,
  ReadWriteSplitClient,
  Transactional,
  isTransactional,
  createDatabaseClient,
} from "./db-integration.js";
export type {
  DbDriver,
  DbConnectionOptions,
  QueryResult,
  ExecuteResult,
  DatabaseClient,
  ReadWriteSplitConfig,
} from "./db-integration.js";

// ─── Module 13: Cache Integration ────────────────────────────────────────────
export {
  InMemoryCacheClient,
  CacheMiddleware,
  CacheMutex,
  CacheBackedRateLimiterStore,
  buildCacheKey,
  Cacheable,
  CacheEvict,
} from "./cache-integration.js";
export type {
  CacheClient,
  CacheKeyStrategy,
  CacheableOptions,
  CacheEvictOptions,
} from "./cache-integration.js";

// ─── Module 14: Message Queue Integration ────────────────────────────────────
export {
  InMemoryMessageQueue,
  MessageQueueMiddleware,
  InMemoryOutbox,
  Publish,
} from "./mq-integration.js";
export type {
  Message,
  PublishOptions,
  ConsumeOptions,
  MessageQueueClient,
  PublishDecoratorOptions,
  OutboxEntry,
} from "./mq-integration.js";

// ─── Module 15: Browser Integration ──────────────────────────────────────────
export {
  MockBrowserPage,
  MockBrowserPool,
  BrowserMiddleware,
  getRandomUserAgent,
  humanDelay,
  getBrowserPool,
  withBrowserPage,
} from "./browser-integration.js";
export type {
  WaitUntil,
  NavigateOptions,
  ScreenshotOptions,
  ExtractOptions,
  FillOptions,
  BrowserPage,
  BrowserPool,
  BrowserPoolOptions,
} from "./browser-integration.js";

// ─── Health Server & Monitoring ───────────────────────────────────────────────
export {
  HealthServer,
  createHealthServer,
} from "./health-server.js";
export type { HealthServerOptions } from "./health-server.js";

// ─── M4: Integration Module Lifecycle ────────────────────────────────────────
export type { IntegrationModule } from "./application.js";

// ─── M4: Vector DB Integration ───────────────────────────────────────────────
export {
  PgVectorStore,
  QdrantStore,
  EmbeddingClient,
  VectorIntegration,
  InMemoryVectorStore,
} from "./vector-integration.js";
export type {
  VectorStore,
  VectorRecord,
  SearchResult,
  PgVectorConfig,
  QdrantConfig,
  EmbeddingClientConfig,
  VectorIntegrationConfig,
} from "./vector-integration.js";

// ─── M4: LLM Integration ─────────────────────────────────────────────────────
export {
  OpenAILLMClient,
  LLMIntegration,
  MockLLMClient,
} from "./llm-integration.js";
export type {
  LLMClient,
  ChatMessage,
  ChatOptions,
  OpenAILLMClientConfig,
} from "./llm-integration.js";

// ─── M4: FileSystem Integration ───────────────────────────────────────────────
export {
  LocalFileSystemAdapter,
  FileSystemIntegration,
  validateSandboxPath,
  detectMimeType,
} from "./filesystem-integration.js";
export type {
  FileSystemAdapter,
  FileEntry,
  FileSystemIntegrationConfig,
  FsReadResult,
  FsListEntry,
  GrepMatch,
} from "./filesystem-integration.js";

// ─── M4: Extended Cache & MQ exports ─────────────────────────────────────────
export {
  CacheIntegration,
  CachePut,
  interpolateKey,
} from "./cache-integration.js";
export type { CachePutOptions, CacheIntegrationConfig } from "./cache-integration.js";

export {
  MQIntegration,
  KafkaDriver,
  RabbitMQDriver,
  Subscribe,
} from "./mq-integration.js";
export type {
  MQDriver,
  MQIntegrationConfig,
  SubscribeDecoratorOptions,
} from "./mq-integration.js";

// ─── M4: Extended Browser exports ────────────────────────────────────────────
export {
  BrowserIntegration,
  PlaywrightBrowserPool,
} from "./browser-integration.js";

// ─── Transport Layer ─────────────────────────────────────────────────────────
export type {
  TransportAdapter,
  RequestContext,
  TransportConfig,
  StdioTransportConfig,
  StreamableHttpTransportConfig as StreamableHttpTransportConfigType,
  SseTransportConfig,
  BaseTransportConfig,
} from "./transport/types.js";
export {
  StdioTransportAdapter,
  StreamableHttpTransportAdapter,
  SseTransportAdapter,
  buildStdioRequestContext,
  buildHttpRequestContext,
  requestContextStorage,
  runWithRequestContext,
  getCurrentRequestContext,
} from "./transport/index.js";

// ─── Config Middleware Factory ────────────────────────────────────────────────
export {
  createAuthMiddleware,
  createRateLimitMiddleware,
  createAuditMiddleware,
  createObservabilityMiddleware,
  createSandboxMiddleware,
  createMiddlewaresFromConfig,
} from "./config-middleware-factory.js";

// ─── Production Drivers ──────────────────────────────────────────────────────
export { PostgreSQLClient } from "./integrations/database/postgresql-client.js";
export type { PostgreSQLClientOptions } from "./integrations/database/postgresql-client.js";

export { MySQLClient } from "./integrations/database/mysql-client.js";
export type { MySQLClientOptions } from "./integrations/database/mysql-client.js";

export { RedisRateLimiterStore } from "./integrations/rate-limit/redis-rate-limiter-store.js";
export type { RedisRateLimiterStoreOptions } from "./integrations/rate-limit/redis-rate-limiter-store.js";

export { OTLPTraceExporter } from "./integrations/observability/otlp-trace-exporter.js";
export type { OTLPTraceExporterOptions } from "./integrations/observability/otlp-trace-exporter.js";

export { PrometheusMetricsExporter } from "./integrations/observability/prometheus-metrics-exporter.js";
export type { PrometheusMetricsExporterOptions } from "./integrations/observability/prometheus-metrics-exporter.js";

// ─── Utility ─────────────────────────────────────────────────────────────────
export { dynamicRequire, dynamicRequireSync } from "./utils/dynamic-require.js";

// ─── Deploy: Env Resolver ────────────────────────────────────────────────────
export { resolveEnvPlaceholders } from "./config/env-resolver.js";

// ─── Deploy: Config Validator ────────────────────────────────────────────────
export {
  validateDeployConfig,
  assertDeployReady,
} from "./config/deploy-validator.js";
export type {
  DeployValidationIssue,
  DeployValidationResult,
  DeployTarget as DeployConfigTarget,
} from "./config/deploy-validator.js";
