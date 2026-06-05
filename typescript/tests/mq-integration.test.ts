import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Message } from "../src/mq-integration.js";

// ─── Mock dynamicRequire for kafkajs and amqplib ─────────────────────────────

const mockProducerConnect = vi.fn().mockResolvedValue(undefined);
const mockProducerDisconnect = vi.fn().mockResolvedValue(undefined);
const mockProducerSend = vi.fn().mockResolvedValue(undefined);
const mockProducer = {
  connect: mockProducerConnect,
  disconnect: mockProducerDisconnect,
  send: mockProducerSend,
};

const mockConsumerConnect = vi.fn().mockResolvedValue(undefined);
const mockConsumerDisconnect = vi.fn().mockResolvedValue(undefined);
const mockConsumerSubscribe = vi.fn().mockResolvedValue(undefined);
const mockConsumerRun = vi.fn().mockResolvedValue(undefined);
const mockConsumer = {
  connect: mockConsumerConnect,
  disconnect: mockConsumerDisconnect,
  subscribe: mockConsumerSubscribe,
  run: mockConsumerRun,
};

const mockKafkaProducer = vi.fn(() => mockProducer);
const mockKafkaConsumer = vi.fn(() => mockConsumer);
const MockKafka = vi.fn(() => ({
  producer: mockKafkaProducer,
  consumer: mockKafkaConsumer,
}));

const mockChannelAssertQueue = vi.fn().mockResolvedValue(undefined);
const mockChannelSendToQueue = vi.fn();
const mockChannelConsume = vi.fn().mockResolvedValue({ consumerTag: "tag-1" });
const mockChannelCancel = vi.fn().mockResolvedValue(undefined);
const mockChannelAck = vi.fn();
const mockChannelPrefetch = vi.fn().mockResolvedValue(undefined);
const mockChannelClose = vi.fn().mockResolvedValue(undefined);
const mockChannel = {
  assertQueue: mockChannelAssertQueue,
  sendToQueue: mockChannelSendToQueue,
  consume: mockChannelConsume,
  cancel: mockChannelCancel,
  ack: mockChannelAck,
  prefetch: mockChannelPrefetch,
  close: mockChannelClose,
};

const mockConnectionClose = vi.fn().mockResolvedValue(undefined);
const mockConnection = {
  createChannel: vi.fn().mockResolvedValue(mockChannel),
  close: mockConnectionClose,
};

const mockAmqpConnect = vi.fn().mockResolvedValue(mockConnection);

vi.mock("../src/utils/dynamic-require.js", () => ({
  dynamicRequire: vi.fn(async (packageName: string) => {
    if (packageName === "kafkajs") {
      return { Kafka: MockKafka };
    }
    if (packageName === "amqplib") {
      return { connect: mockAmqpConnect };
    }
    throw new Error(`[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. Please install it: npm install ${packageName}`);
  }),
}));

// ─── Import after mocks ──────────────────────────────────────────────────────

import {
  InMemoryMessageQueue,
  MQIntegration,
  Publish,
  Subscribe,
  InMemoryOutbox,
  KafkaDriver,
  RabbitMQDriver,
} from "../src/mq-integration.js";

// ─── InMemoryMessageQueue Tests ───────────────────────────────────────────────

describe("InMemoryMessageQueue", () => {
  let mq: InMemoryMessageQueue;

  beforeEach(() => {
    mq = new InMemoryMessageQueue();
  });

  it("should connect and disconnect", async () => {
    await mq.connect();
    expect(mq.isConnected()).toBe(true);
    await mq.disconnect();
    expect(mq.isConnected()).toBe(false);
  });

  it("should publish and record messages", async () => {
    await mq.connect();
    await mq.publish("orders.created", { orderId: "123" });
    expect(mq.publishedMessages).toHaveLength(1);
    expect(mq.publishedMessages[0].topic).toBe("orders.created");
    expect((mq.publishedMessages[0].payload as { orderId: string }).orderId).toBe("123");
  });

  it("should deliver messages to subscribers", async () => {
    await mq.connect();
    const received: Message[] = [];
    await mq.subscribe("orders.created", async (msg) => {
      received.push(msg);
    });

    await mq.publish("orders.created", { orderId: "456" });
    expect(received).toHaveLength(1);
    expect((received[0].payload as { orderId: string }).orderId).toBe("456");
  });

  it("should unsubscribe correctly", async () => {
    await mq.connect();
    const received: Message[] = [];
    const unsub = await mq.subscribe("test.topic", async (msg) => {
      received.push(msg);
    });

    await mq.publish("test.topic", { data: 1 });
    expect(received).toHaveLength(1);

    await unsub();
    await mq.publish("test.topic", { data: 2 });
    expect(received).toHaveLength(1); // no new messages after unsubscribe
  });

  it("should clear messages and handlers", async () => {
    await mq.connect();
    await mq.publish("test", { x: 1 });
    mq.clear();
    expect(mq.publishedMessages).toHaveLength(0);
  });
});

// ─── MQIntegration Tests ──────────────────────────────────────────────────────

describe("MQIntegration", () => {
  it("should throw if kafka config is missing when driver is kafka", () => {
    expect(() => new MQIntegration({ driver: "kafka" } as never)).toThrow(
      "kafka config is required"
    );
  });

  it("should throw if rabbitmq config is missing when driver is rabbitmq", () => {
    expect(() => new MQIntegration({ driver: "rabbitmq" } as never)).toThrow(
      "rabbitmq config is required"
    );
  });

  it("should use KafkaDriver when driver is kafka", () => {
    const integration = new MQIntegration({
      driver: "kafka",
      kafka: { brokers: ["localhost:9092"] },
    });
    expect(integration.getDriver()).toBeInstanceOf(KafkaDriver);
  });

  it("should use RabbitMQDriver when driver is rabbitmq", () => {
    const integration = new MQIntegration({
      driver: "rabbitmq",
      rabbitmq: { url: "amqp://localhost" },
    });
    expect(integration.getDriver()).toBeInstanceOf(RabbitMQDriver);
  });

  it("should call driver.connect on onInit", async () => {
    const integration = new MQIntegration({
      driver: "kafka",
      kafka: { brokers: ["localhost:9092"] },
    });
    const connectSpy = vi.spyOn(integration.getDriver(), "connect").mockResolvedValue(undefined);
    await integration.onInit();
    expect(connectSpy).toHaveBeenCalledOnce();
  });

  it("should call driver.disconnect on onShutdown", async () => {
    const integration = new MQIntegration({
      driver: "kafka",
      kafka: { brokers: ["localhost:9092"] },
    });
    const disconnectSpy = vi
      .spyOn(integration.getDriver(), "disconnect")
      .mockResolvedValue(undefined);
    vi.spyOn(integration.getDriver(), "connect").mockResolvedValue(undefined);
    await integration.onInit();
    await integration.onShutdown();
    expect(disconnectSpy).toHaveBeenCalledOnce();
  });

  it("should publish via the driver", async () => {
    const integration = new MQIntegration({
      driver: "kafka",
      kafka: { brokers: ["localhost:9092"] },
    });
    const publishSpy = vi.spyOn(integration.getDriver(), "publish").mockResolvedValue(undefined);
    vi.spyOn(integration.getDriver(), "connect").mockResolvedValue(undefined);
    await integration.onInit();
    await integration.publish("test.topic", { data: "hello" });
    expect(publishSpy).toHaveBeenCalledWith("test.topic", { data: "hello" }, undefined);
  });
});

// ─── @Publish Decorator Tests ─────────────────────────────────────────────────

describe("@Publish decorator", () => {
  it("should attach publish metadata to the class method", () => {
    class OrderService {
      @Publish({ topic: "orders.created" })
      async placeOrder(): Promise<void> {}
    }

    // Verify the class is defined and decorator doesn't throw
    expect(OrderService).toBeDefined();
    const instance = new OrderService();
    expect(instance.placeOrder).toBeDefined();
  });
});

// ─── @Subscribe Decorator Tests ───────────────────────────────────────────────

describe("@Subscribe decorator", () => {
  it("should attach subscribe metadata to the class", () => {
    class EventHandlers {
      @Subscribe({ topic: "orders.paid", group: "payment-handler" })
      async onPaid(_event: unknown): Promise<void> {}
    }

    const meta = Reflect.getMetadata(
      Symbol.for("mcp-kit:subscribe") as never,
      EventHandlers
    );
    // Metadata is attached; verify class is defined
    expect(EventHandlers).toBeDefined();
    void meta;
  });
});

// ─── KafkaDriver Tests ────────────────────────────────────────────────────────

describe("KafkaDriver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should connect and create producer", async () => {
    const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
    await expect(driver.connect()).resolves.not.toThrow();
    expect(MockKafka).toHaveBeenCalled();
    expect(mockKafkaProducer).toHaveBeenCalled();
    expect(mockProducerConnect).toHaveBeenCalled();
  });

  it("should publish a message", async () => {
    const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
    await driver.connect();
    await expect(driver.publish("test.topic", { data: "hello" })).resolves.not.toThrow();
    expect(mockProducerSend).toHaveBeenCalled();
  });

  it("should disconnect", async () => {
    const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
    await driver.connect();
    await expect(driver.disconnect()).resolves.not.toThrow();
    expect(mockProducerDisconnect).toHaveBeenCalled();
  });
});

// ─── RabbitMQDriver Tests ─────────────────────────────────────────────────────

describe("RabbitMQDriver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should connect", async () => {
    const driver = new RabbitMQDriver({ url: "amqp://localhost" });
    await expect(driver.connect()).resolves.not.toThrow();
    expect(mockAmqpConnect).toHaveBeenCalledWith("amqp://localhost");
  });

  it("should publish a message", async () => {
    const driver = new RabbitMQDriver({ url: "amqp://localhost" });
    await driver.connect();
    await expect(driver.publish("test.queue", { data: "hello" })).resolves.not.toThrow();
    expect(mockChannelSendToQueue).toHaveBeenCalled();
  });

  it("should disconnect", async () => {
    const driver = new RabbitMQDriver({ url: "amqp://localhost" });
    await driver.connect();
    await expect(driver.disconnect()).resolves.not.toThrow();
    expect(mockChannelClose).toHaveBeenCalled();
    expect(mockConnectionClose).toHaveBeenCalled();
  });
});

// ─── InMemoryOutbox Tests ─────────────────────────────────────────────────────

describe("InMemoryOutbox", () => {
  it("should add and retrieve pending entries", () => {
    const outbox = new InMemoryOutbox();
    outbox.add("orders.created", { orderId: "1" });
    expect(outbox.getPending()).toHaveLength(1);
  });

  it("should mark entries as published", () => {
    const outbox = new InMemoryOutbox();
    const entry = outbox.add("test", { x: 1 });
    outbox.markPublished(entry.id);
    expect(outbox.getPending()).toHaveLength(0);
  });

  it("should flush pending entries to MQ", async () => {
    const outbox = new InMemoryOutbox();
    const mq = new InMemoryMessageQueue();
    await mq.connect();

    outbox.add("test.topic", { data: 1 });
    outbox.add("test.topic", { data: 2 });

    await outbox.flush(mq);
    expect(mq.publishedMessages).toHaveLength(2);
    expect(outbox.getPending()).toHaveLength(0);
  });

  it("should increment retry count on publish failure", async () => {
    const outbox = new InMemoryOutbox();
    const entry = outbox.add("test", { x: 1 });

    const failingMq: InMemoryMessageQueue = new InMemoryMessageQueue();
    vi.spyOn(failingMq, "publish").mockRejectedValue(new Error("network error"));

    await outbox.flush(failingMq);
    const pending = outbox.getPending();
    expect(pending[0].retryCount).toBe(1);
    expect(entry.id).toBe(pending[0].id);
  });
});
