import { describe, it, expect, vi, beforeEach } from "vitest";
import { InMemoryMessageQueue } from "../src/mq-integration.js";
import type { Message } from "../src/mq-integration.js";

// ─── Mock dynamicRequire for kafkajs and amqplib ─────────────────────────────

// Kafka mocks
const mockProducerConnect = vi.fn().mockResolvedValue(undefined);
const mockProducerDisconnect = vi.fn().mockResolvedValue(undefined);
const mockProducerSend = vi.fn().mockResolvedValue(undefined);
const mockProducer = {
  connect: mockProducerConnect,
  disconnect: mockProducerDisconnect,
  send: mockProducerSend,
};

const mockConsumerConnect = vi.fn().mockResolvedValue(undefined);
const mockConsumerSubscribe = vi.fn().mockResolvedValue(undefined);
const mockConsumerRun = vi.fn().mockResolvedValue(undefined);
const mockConsumerDisconnect = vi.fn().mockResolvedValue(undefined);
const mockConsumer = {
  connect: mockConsumerConnect,
  subscribe: mockConsumerSubscribe,
  run: mockConsumerRun,
  disconnect: mockConsumerDisconnect,
};

const mockKafkaProducer = vi.fn(() => mockProducer);
const mockKafkaConsumer = vi.fn(() => mockConsumer);

const MockKafka = vi.fn(() => ({
  producer: mockKafkaProducer,
  consumer: mockKafkaConsumer,
}));

// RabbitMQ mocks
const mockChannelClose = vi.fn().mockResolvedValue(undefined);
const mockChannelAssertQueue = vi.fn().mockResolvedValue(undefined);
const mockChannelSendToQueue = vi.fn();
const mockChannelConsume = vi.fn().mockResolvedValue({ consumerTag: "tag-1" });
const mockChannelCancel = vi.fn().mockResolvedValue(undefined);
const mockChannelAck = vi.fn();
const mockChannelPrefetch = vi.fn().mockResolvedValue(undefined);
const mockChannel = {
  close: mockChannelClose,
  assertQueue: mockChannelAssertQueue,
  sendToQueue: mockChannelSendToQueue,
  consume: mockChannelConsume,
  cancel: mockChannelCancel,
  ack: mockChannelAck,
  prefetch: mockChannelPrefetch,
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

// ─── KafkaDriver Tests ────────────────────────────────────────────────────────

describe("KafkaDriver", () => {
  let KafkaDriver: typeof import("../src/mq-integration.js").KafkaDriver;

  beforeEach(async () => {
    vi.clearAllMocks();

    const mod = await import("../src/mq-integration.js");
    KafkaDriver = mod.KafkaDriver;
  });

  describe("connect()", () => {
    it("should create a Kafka client and connect the producer", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.connect();

      expect(MockKafka).toHaveBeenCalledWith(
        expect.objectContaining({
          brokers: ["localhost:9092"],
        }),
      );
      expect(mockKafkaProducer).toHaveBeenCalled();
      expect(mockProducerConnect).toHaveBeenCalled();
    });

    it("should pass clientId, ssl, and sasl config", async () => {
      const driver = new KafkaDriver({
        brokers: ["localhost:9092"],
        clientId: "my-app",
        ssl: true,
        sasl: { mechanism: "plain", username: "user", password: "pass" },
      });
      await driver.connect();

      expect(MockKafka).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: "my-app",
          ssl: true,
          sasl: { mechanism: "plain", username: "user", password: "pass" },
        }),
      );
    });
  });

  describe("publish()", () => {
    it("should throw if not connected", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await expect(driver.publish("topic", { data: "test" })).rejects.toThrow(
        /not connected/,
      );
    });

    it("should send a message to the topic", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.connect();
      await driver.publish("my-topic", { key: "value" });

      expect(mockProducerSend).toHaveBeenCalledWith({
        topic: "my-topic",
        messages: [
          expect.objectContaining({
            value: JSON.stringify({ key: "value" }),
          }),
        ],
      });
    });

    it("should include partitionKey and headers when provided", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.connect();
      await driver.publish("topic", { data: 1 }, {
        partitionKey: "pk-1",
        headers: { traceId: "abc" },
      });

      expect(mockProducerSend).toHaveBeenCalledWith({
        topic: "topic",
        messages: [
          expect.objectContaining({
            key: "pk-1",
            headers: { traceId: "abc" },
          }),
        ],
      });
    });
  });

  describe("subscribe()", () => {
    it("should throw if not connected", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await expect(driver.subscribe("topic", vi.fn())).rejects.toThrow(
        /not connected/,
      );
    });

    it("should create a consumer and subscribe to the topic", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.connect();
      const unsubscribe = await driver.subscribe("my-topic", vi.fn());

      expect(mockKafkaConsumer).toHaveBeenCalled();
      expect(mockConsumerSubscribe).toHaveBeenCalledWith({
        topic: "my-topic",
        fromBeginning: false,
      });
      expect(mockConsumerRun).toHaveBeenCalled();

      // Unsubscribe should disconnect consumer
      await unsubscribe();
      expect(mockConsumerDisconnect).toHaveBeenCalled();
    });

    it("should use custom groupId and fromBeginning options", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.connect();
      await driver.subscribe("my-topic", vi.fn(), {
        groupId: "custom-group",
        fromBeginning: true,
      });

      expect(mockKafkaConsumer).toHaveBeenCalledWith({
        groupId: "custom-group",
      });
      expect(mockConsumerSubscribe).toHaveBeenCalledWith({
        topic: "my-topic",
        fromBeginning: true,
      });
    });
  });

  describe("disconnect()", () => {
    it("should disconnect all consumers and the producer", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.connect();
      await driver.subscribe("topic", vi.fn());
      await driver.disconnect();

      expect(mockConsumerDisconnect).toHaveBeenCalled();
      expect(mockProducerDisconnect).toHaveBeenCalled();
    });

    it("should be a no-op if not connected", async () => {
      const driver = new KafkaDriver({ brokers: ["localhost:9092"] });
      await driver.disconnect(); // Should not throw
    });
  });
});

// ─── RabbitMQDriver Tests ─────────────────────────────────────────────────────

describe("RabbitMQDriver", () => {
  let RabbitMQDriver: typeof import("../src/mq-integration.js").RabbitMQDriver;

  beforeEach(async () => {
    vi.clearAllMocks();

    const mod = await import("../src/mq-integration.js");
    RabbitMQDriver = mod.RabbitMQDriver;
  });

  describe("connect()", () => {
    it("should connect to RabbitMQ and create a channel", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await driver.connect();

      expect(mockAmqpConnect).toHaveBeenCalledWith("amqp://localhost");
      expect(mockConnection.createChannel).toHaveBeenCalled();
    });

    it("should set prefetch when configured", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost", prefetch: 10 });
      await driver.connect();

      expect(mockChannelPrefetch).toHaveBeenCalledWith(10);
    });
  });

  describe("publish()", () => {
    it("should throw if not connected", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await expect(driver.publish("queue", { data: 1 })).rejects.toThrow(
        /not connected/,
      );
    });

    it("should assert queue and send message", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await driver.connect();
      await driver.publish("my-queue", { key: "value" });

      expect(mockChannelAssertQueue).toHaveBeenCalledWith("my-queue", { durable: true });
      expect(mockChannelSendToQueue).toHaveBeenCalledWith(
        "my-queue",
        expect.any(Buffer),
        expect.objectContaining({ persistent: true }),
      );
    });
  });

  describe("subscribe()", () => {
    it("should throw if not connected", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await expect(driver.subscribe("queue", vi.fn())).rejects.toThrow(
        /not connected/,
      );
    });

    it("should assert queue and DLQ, then consume", async () => {
      const handler = vi.fn().mockResolvedValue(undefined);
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await driver.connect();
      const unsubscribe = await driver.subscribe("my-queue", handler);

      expect(mockChannelAssertQueue).toHaveBeenCalledWith("my-queue", { durable: true });
      expect(mockChannelAssertQueue).toHaveBeenCalledWith("my-queue.dlq", { durable: true });
      expect(mockChannelConsume).toHaveBeenCalledWith("my-queue", expect.any(Function));

      // Unsubscribe
      await unsubscribe();
      expect(mockChannelCancel).toHaveBeenCalledWith("tag-1");
    });
  });

  describe("disconnect()", () => {
    it("should close channel and connection", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await driver.connect();
      await driver.disconnect();

      expect(mockChannelClose).toHaveBeenCalled();
      expect(mockConnectionClose).toHaveBeenCalled();
    });

    it("should be a no-op if not connected", async () => {
      const driver = new RabbitMQDriver({ url: "amqp://localhost" });
      await driver.disconnect(); // Should not throw
    });
  });
});

// ─── InMemoryMessageQueue Tests ───────────────────────────────────────────────

describe("InMemoryMessageQueue", () => {
  let mq: InMemoryMessageQueue;

  beforeEach(() => {
    mq = new InMemoryMessageQueue();
  });

  describe("connect/disconnect", () => {
    it("should track connected state", async () => {
      expect(mq.isConnected()).toBe(false);
      await mq.connect();
      expect(mq.isConnected()).toBe(true);
      await mq.disconnect();
      expect(mq.isConnected()).toBe(false);
    });
  });

  describe("publish()", () => {
    it("should store published messages", async () => {
      await mq.connect();
      await mq.publish("topic1", { value: 42 });
      await mq.publish("topic2", { value: 99 });

      expect(mq.publishedMessages).toHaveLength(2);
      expect(mq.publishedMessages[0].topic).toBe("topic1");
      expect(mq.publishedMessages[1].topic).toBe("topic2");
    });
  });

  describe("subscribe()", () => {
    it("should call handler when message is published to subscribed topic", async () => {
      await mq.connect();
      const handler = vi.fn().mockResolvedValue(undefined);
      await mq.subscribe("topic1", handler);

      await mq.publish("topic1", { value: 42 });

      expect(handler).toHaveBeenCalledTimes(1);
      const msg = handler.mock.calls[0][0] as Message;
      expect(msg.topic).toBe("topic1");
      expect(msg.payload).toEqual({ value: 42 });
    });

    it("should not call handler for messages on other topics", async () => {
      await mq.connect();
      const handler = vi.fn().mockResolvedValue(undefined);
      await mq.subscribe("topic1", handler);

      await mq.publish("topic2", { value: 99 });

      expect(handler).not.toHaveBeenCalled();
    });

    it("should support unsubscribing", async () => {
      await mq.connect();
      const handler = vi.fn().mockResolvedValue(undefined);
      const unsub = await mq.subscribe("topic1", handler);

      await unsub(); // unsubscribe
      await mq.publish("topic1", { value: 42 });

      expect(handler).not.toHaveBeenCalled();
    });
  });

  describe("clear()", () => {
    it("should clear all published messages and handlers", async () => {
      await mq.connect();
      const handler = vi.fn().mockResolvedValue(undefined);
      await mq.subscribe("topic1", handler);
      await mq.publish("topic1", { value: 1 });

      mq.clear();

      expect(mq.publishedMessages).toHaveLength(0);

      await mq.publish("topic1", { value: 2 });
      // Handler was cleared, so it shouldn't be called
      expect(handler).toHaveBeenCalledTimes(1); // only the first call before clear
    });
  });
});