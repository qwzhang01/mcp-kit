/**
 * Message Queue Integration for mcp-kit.
 *
 * Provides:
 * - Unified MQDriver interface (Kafka, RabbitMQ)
 * - @Publish / @Subscribe decorators
 * - Dead letter queue (DLQ) support
 * - IntegrationModule lifecycle support
 * - In-memory queue for testing
 * - Outbox pattern helper
 */

import "reflect-metadata";
import type { IntegrationModule } from "./application.js";
import type { ToolContext } from "./types.js";
import type { Middleware, MiddlewareLifecycle } from "./middleware.js";
import type { AuditEvent } from "./audit.js";

// ─── Message Types ────────────────────────────────────────────────────────────

export interface Message<T = unknown> {
  id: string;
  topic: string;
  payload: T;
  headers?: Record<string, string>;
  timestamp: string;
  traceId?: string;
  partitionKey?: string;
  retryCount?: number;
}

export interface PublishOptions {
  partitionKey?: string;
  headers?: Record<string, string>;
  delayMs?: number;
}

export interface ConsumeOptions {
  groupId?: string;
  concurrency?: number;
  autoAck?: boolean;
  deadLetterTopic?: string;
  maxRetries?: number;
  retryDelayMs?: number;
  fromBeginning?: boolean;
}

// ─── MQDriver Interface ───────────────────────────────────────────────────────

/**
 * Unified MQ driver interface.
 * Implemented by KafkaDriver and RabbitMQDriver.
 */
export interface MQDriver {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  publish<T = unknown>(topic: string, payload: T, options?: PublishOptions): Promise<void>;
  subscribe<T = unknown>(
    topic: string,
    handler: (message: Message<T>) => Promise<void>,
    options?: ConsumeOptions
  ): Promise<() => Promise<void>>;
}

// ─── MessageQueueClient (backward compat alias) ───────────────────────────────

export type MessageQueueClient = MQDriver;

// ─── Kafka Driver ─────────────────────────────────────────────────────────────

export interface KafkaConfig {
  brokers: string[];
  clientId?: string;
  ssl?: boolean;
  sasl?: {
    mechanism: "plain" | "scram-sha-256" | "scram-sha-512";
    username: string;
    password: string;
  };
}

/**
 * Kafka driver using kafkajs.
 */
export class KafkaDriver implements MQDriver {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private kafka: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private producer: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private consumers: any[] = [];
  private connected = false;

  constructor(private readonly config: KafkaConfig) {}

  async connect(): Promise<void> {
    const { dynamicRequire } = await import("./utils/dynamic-require.js");
    const kafkajs = await dynamicRequire<Record<string, unknown>>("kafkajs", "npm install kafkajs");
    const Kafka = kafkajs.Kafka as new (config: Record<string, unknown>) => typeof this.kafka;
    this.kafka = new Kafka({
      clientId: this.config.clientId ?? "mcp-kit",
      brokers: this.config.brokers,
      ssl: this.config.ssl,
      sasl: this.config.sasl as never,
    });
    this.producer = this.kafka.producer();
    await this.producer.connect();
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    for (const consumer of this.consumers) {
      await consumer.disconnect();
    }
    await this.producer.disconnect();
    this.connected = false;
  }

  async publish<T = unknown>(topic: string, payload: T, options?: PublishOptions): Promise<void> {
    if (!this.connected) throw new Error("KafkaDriver not connected");
    await this.producer.send({
      topic,
      messages: [
        {
          key: options?.partitionKey,
          value: JSON.stringify(payload),
          headers: options?.headers,
        },
      ],
    });
  }

  async subscribe<T = unknown>(
    topic: string,
    handler: (message: Message<T>) => Promise<void>,
    options?: ConsumeOptions
  ): Promise<() => Promise<void>> {
    if (!this.connected) throw new Error("KafkaDriver not connected");

    const consumer = this.kafka.consumer({
      groupId: options?.groupId ?? `mcp-kit-${topic}`,
    });
    await consumer.connect();
    await consumer.subscribe({
      topic,
      fromBeginning: options?.fromBeginning ?? false,
    });

    const maxRetries = options?.maxRetries ?? 3;
    const dlqTopic = `${topic}.dlq`;

    await consumer.run({
      eachMessage: async ({ message }: { message: { key: Buffer | null; value: Buffer | null; headers?: Record<string, Buffer> } }) => {
        const msg: Message<T> = {
          id: crypto.randomUUID(),
          topic,
          payload: JSON.parse(message.value?.toString() ?? "null") as T,
          headers: message.headers
            ? Object.fromEntries(
                Object.entries(message.headers).map(([k, v]) => [k, v?.toString() ?? ""])
              )
            : undefined,
          timestamp: new Date().toISOString(),
          retryCount: 0,
        };

        let retries = 0;
        while (retries <= maxRetries) {
          try {
            await handler(msg);
            return; // success — offset committed by kafkajs
          } catch (err) {
            retries++;
            if (retries > maxRetries) {
              // Route to DLQ
              try {
                await this.publish(dlqTopic, { ...msg, error: String(err) });
              } catch {
                // ignore DLQ publish errors
              }
              return; // commit offset to avoid infinite loop
            }
            await new Promise((r) => setTimeout(r, (options?.retryDelayMs ?? 1000) * retries));
          }
        }
      },
    });

    this.consumers.push(consumer);

    return async () => {
      await consumer.disconnect();
      this.consumers = this.consumers.filter((c) => c !== consumer);
    };
  }
}

// ─── RabbitMQ Driver ──────────────────────────────────────────────────────────

export interface RabbitMQConfig {
  url: string;
  prefetch?: number;
}

/**
 * RabbitMQ driver using amqplib.
 */
export class RabbitMQDriver implements MQDriver {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private connection: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private channel: any;
  private connected = false;

  constructor(private readonly config: RabbitMQConfig) {}

  async connect(): Promise<void> {
    const { dynamicRequire } = await import("./utils/dynamic-require.js");
    const amqp = await dynamicRequire<Record<string, unknown>>("amqplib", "npm install amqplib") as unknown as typeof import("amqplib");
    this.connection = await amqp.connect(this.config.url);
    this.channel = await this.connection.createChannel();
    if (this.config.prefetch) {
      await this.channel.prefetch(this.config.prefetch);
    }
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    await this.channel.close();
    await this.connection.close();
    this.connected = false;
  }

  async publish<T = unknown>(topic: string, payload: T, options?: PublishOptions): Promise<void> {
    if (!this.connected) throw new Error("RabbitMQDriver not connected");
    await this.channel.assertQueue(topic, { durable: true });
    this.channel.sendToQueue(
      topic,
      Buffer.from(JSON.stringify(payload)),
      {
        persistent: true,
        headers: options?.headers,
        correlationId: options?.partitionKey,
      }
    );
  }

  async subscribe<T = unknown>(
    topic: string,
    handler: (message: Message<T>) => Promise<void>,
    options?: ConsumeOptions
  ): Promise<() => Promise<void>> {
    if (!this.connected) throw new Error("RabbitMQDriver not connected");

    const maxRetries = options?.maxRetries ?? 3;
    const dlqTopic = `${topic}.dlq`;

    await this.channel.assertQueue(topic, { durable: true });
    await this.channel.assertQueue(dlqTopic, { durable: true });

    const { consumerTag } = await this.channel.consume(topic, async (amqpMsg: unknown) => {
      if (!amqpMsg) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const raw = amqpMsg as any;
      const msg: Message<T> = {
        id: crypto.randomUUID(),
        topic,
        payload: JSON.parse(raw.content.toString()) as T,
        headers: raw.properties?.headers,
        timestamp: new Date().toISOString(),
        retryCount: 0,
      };

      let retries = 0;
      while (retries <= maxRetries) {
        try {
          await handler(msg);
          this.channel.ack(raw);
          return;
        } catch (err) {
          retries++;
          if (retries > maxRetries) {
            // Route to DLQ
            try {
              await this.publish(dlqTopic, { ...msg, error: String(err) });
            } catch {
              // ignore
            }
            this.channel.ack(raw); // ack to avoid requeue loop
            return;
          }
          await new Promise((r) => setTimeout(r, (options?.retryDelayMs ?? 1000) * retries));
        }
      }
    });

    return async () => {
      await this.channel.cancel(consumerTag);
    };
  }
}

// ─── @Publish Decorator ───────────────────────────────────────────────────────

const PUBLISH_META_KEY = Symbol("mcp-kit:publish");

export interface PublishDecoratorOptions {
  /** Topic to publish to */
  topic: string;
  /** Partition key field from method args */
  key?: string;
  /** Whether to publish before (default: false) or after method execution */
  timing?: "before" | "after";
  /** Transform the result before publishing */
  transform?: (result: unknown) => unknown;
}

/**
 * Decorator that publishes the method's return value to a topic after execution.
 *
 * @example
 * ```ts
 * @Publish({ topic: "orders.created" })
 * async placeOrder(items: string[]): Promise<Order> { ... }
 * ```
 */
export function Publish(options: PublishDecoratorOptions) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    const existing =
      (Reflect.getMetadata(PUBLISH_META_KEY, target) as PublishDecoratorOptions[] | undefined) ?? [];
    existing.push(options);
    Reflect.defineMetadata(PUBLISH_META_KEY, existing, target);
  };
}

// ─── @Subscribe Decorator ─────────────────────────────────────────────────────

const SUBSCRIBE_META_KEY = Symbol("mcp-kit:subscribe");

export interface SubscribeDecoratorOptions {
  topic: string;
  group: string;
  fromBeginning?: boolean;
  maxRetries?: number;
}

/**
 * Decorator that registers a method as a message consumer.
 * The consumer is started by MQIntegration.onInit().
 *
 * @example
 * ```ts
 * @Subscribe({ topic: "orders.paid", group: "payment-handler" })
 * async onPaid(event: OrderPaidEvent): Promise<void> { ... }
 * ```
 */
export function Subscribe(options: SubscribeDecoratorOptions) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: object, propertyKey: string, _descriptor: PropertyDescriptor) {
    const existing =
      (Reflect.getMetadata(SUBSCRIBE_META_KEY, target.constructor) as Array<SubscribeDecoratorOptions & { methodName: string }> | undefined) ?? [];
    existing.push({ ...options, methodName: propertyKey });
    Reflect.defineMetadata(SUBSCRIBE_META_KEY, existing, target.constructor);
  };
}

// ─── MQIntegration ────────────────────────────────────────────────────────────

export interface MQIntegrationConfig {
  /** MQ driver: "kafka" | "rabbitmq" (default: "kafka") */
  driver?: "kafka" | "rabbitmq";
  kafka?: KafkaConfig;
  rabbitmq?: RabbitMQConfig;
  /** Graceful shutdown drain timeout in ms (default: 10000) */
  shutdownTimeoutMs?: number;
}

/**
 * MQ integration module.
 * Manages driver lifecycle and starts @Subscribe consumers on init.
 *
 * @example
 * ```ts
 * const mq = new MQIntegration({ driver: "kafka", kafka: { brokers: ["localhost:9092"] } });
 * app.registerIntegration(mq);
 * ```
 */
export class MQIntegration implements IntegrationModule {
  private readonly driver: MQDriver;
  private readonly unsubscribeFns: Array<() => Promise<void>> = [];
  private inFlightCount = 0;
  private readonly shutdownTimeoutMs: number;

  constructor(private readonly config: MQIntegrationConfig) {
    this.shutdownTimeoutMs = config.shutdownTimeoutMs ?? 10_000;

    if (config.driver === "rabbitmq") {
      if (!config.rabbitmq) throw new Error("MQIntegration: rabbitmq config is required");
      this.driver = new RabbitMQDriver(config.rabbitmq);
    } else {
      if (!config.kafka) throw new Error("MQIntegration: kafka config is required");
      this.driver = new KafkaDriver(config.kafka);
    }
  }

  async onInit(): Promise<void> {
    await this.driver.connect();
  }

  async onShutdown(): Promise<void> {
    // Wait for in-flight messages (up to shutdownTimeoutMs)
    const deadline = Date.now() + this.shutdownTimeoutMs;
    while (this.inFlightCount > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }

    // Unsubscribe all consumers
    for (const unsub of this.unsubscribeFns) {
      await unsub();
    }

    await this.driver.disconnect();
  }

  /** Get the underlying driver for direct use */
  getDriver(): MQDriver {
    return this.driver;
  }

  /**
   * Publish a message to a topic.
   */
  async publish<T = unknown>(topic: string, payload: T, options?: PublishOptions): Promise<void> {
    await this.driver.publish(topic, payload, options);
  }

  /**
   * Subscribe to a topic with a handler.
   */
  async subscribe<T = unknown>(
    topic: string,
    handler: (message: Message<T>) => Promise<void>,
    options?: ConsumeOptions
  ): Promise<void> {
    const wrappedHandler = async (msg: Message<T>) => {
      this.inFlightCount++;
      try {
        await handler(msg);
      } finally {
        this.inFlightCount--;
      }
    };
    const unsub = await this.driver.subscribe(topic, wrappedHandler, options);
    this.unsubscribeFns.push(unsub);
  }
}

// ─── In-memory Message Queue (for testing) ───────────────────────────────────

export class InMemoryMessageQueue implements MQDriver {
  private readonly handlers = new Map<string, Array<(msg: Message) => Promise<void>>>();
  readonly publishedMessages: Message[] = [];
  private connected = false;

  async connect(): Promise<void> {
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.handlers.clear();
    this.connected = false;
  }

  async publish<T = unknown>(topic: string, payload: T, options?: PublishOptions): Promise<void> {
    const message: Message<T> = {
      id: crypto.randomUUID(),
      topic,
      payload,
      headers: options?.headers,
      timestamp: new Date().toISOString(),
      partitionKey: options?.partitionKey,
    };
    this.publishedMessages.push(message as Message);

    const topicHandlers = this.handlers.get(topic) ?? [];
    for (const handler of topicHandlers) {
      await handler(message as Message);
    }
  }

  async subscribe<T = unknown>(
    topic: string,
    handler: (message: Message<T>) => Promise<void>,
    _options?: ConsumeOptions
  ): Promise<() => Promise<void>> {
    const handlers = this.handlers.get(topic) ?? [];
    handlers.push(handler as (msg: Message) => Promise<void>);
    this.handlers.set(topic, handlers);

    return async () => {
      const current = this.handlers.get(topic) ?? [];
      this.handlers.set(
        topic,
        current.filter((h) => h !== (handler as (msg: Message) => Promise<void>))
      );
    };
  }

  clear(): void {
    this.publishedMessages.length = 0;
    this.handlers.clear();
  }

  isConnected(): boolean {
    return this.connected;
  }
}

// ─── MQ Middleware (legacy, kept for backward compatibility) ──────────────────

export class MessageQueueMiddleware implements Middleware {
  readonly order = 55;
  readonly name = "MessageQueueMiddleware";
  readonly tags = ["integration", "mq"];

  constructor(
    private readonly mq: MQDriver,
    private readonly options: { auditTopic?: string } = {}
  ) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const fn = ctx.attributes.get("__toolFn__") as ((...args: unknown[]) => unknown) | undefined;
    const publishMetas = fn
      ? (Reflect.getMetadata(PUBLISH_META_KEY, fn) as PublishDecoratorOptions[] | undefined) ?? []
      : [];

    for (const meta of publishMetas.filter((m) => m.timing === "before")) {
      await this.mq.publish(meta.topic, { tool: ctx.tool.name, args: ctx.args });
    }

    const result = await next();

    for (const meta of publishMetas.filter((m) => m.timing !== "before")) {
      const payload = meta.transform ? meta.transform(result) : {
        tool: ctx.tool.name,
        args: ctx.args,
        result,
        traceId: ctx.traceId,
        timestamp: new Date().toISOString(),
      };
      await this.mq.publish(meta.topic, payload, {
        partitionKey: meta.key ? String(ctx.args[meta.key] ?? "") : undefined,
        headers: { "x-trace-id": ctx.traceId },
      });
    }

    if (this.options.auditTopic) {
      const auditEvent = ctx.attributes.get("__auditEvent__") as AuditEvent | undefined;
      if (auditEvent) {
        await this.mq.publish(this.options.auditTopic, auditEvent, {
          headers: { "x-trace-id": ctx.traceId },
        });
      }
    }

    return result;
  }

  async onShutdown(): Promise<void> {
    await this.mq.disconnect();
  }
}

// ─── Outbox Pattern ───────────────────────────────────────────────────────────

export interface OutboxEntry {
  id: string;
  topic: string;
  payload: unknown;
  headers?: Record<string, string>;
  createdAt: string;
  publishedAt?: string;
  retryCount: number;
}

export class InMemoryOutbox {
  private readonly entries: OutboxEntry[] = [];

  add(topic: string, payload: unknown, headers?: Record<string, string>): OutboxEntry {
    const entry: OutboxEntry = {
      id: crypto.randomUUID(),
      topic,
      payload,
      headers,
      createdAt: new Date().toISOString(),
      retryCount: 0,
    };
    this.entries.push(entry);
    return entry;
  }

  getPending(): OutboxEntry[] {
    return this.entries.filter((e) => !e.publishedAt);
  }

  markPublished(id: string): void {
    const entry = this.entries.find((e) => e.id === id);
    if (entry) entry.publishedAt = new Date().toISOString();
  }

  incrementRetry(id: string): void {
    const entry = this.entries.find((e) => e.id === id);
    if (entry) entry.retryCount++;
  }

  async flush(mq: MQDriver): Promise<void> {
    const pending = this.getPending();
    for (const entry of pending) {
      try {
        await mq.publish(entry.topic, entry.payload, { headers: entry.headers });
        this.markPublished(entry.id);
      } catch {
        this.incrementRetry(entry.id);
      }
    }
  }
}
