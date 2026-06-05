import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryCacheClient, InMemoryMessageQueue } from "@mcp-kit/core";

interface DeviceEvent {
  deviceId: string;
  status: "online" | "offline" | "error";
  temperature?: number;
  humidity?: number;
  timestamp: string;
}

describe("ts-iot-events", () => {
  let cache: InMemoryCacheClient;
  let mq: InMemoryMessageQueue;

  beforeEach(() => {
    cache = new InMemoryCacheClient();
    mq = new InMemoryMessageQueue();
  });

  describe("send_command", () => {
    it("should publish command to device topic", async () => {
      const received: unknown[] = [];
      mq.subscribe("device.commands.device-001", async (msg) => {
        received.push(msg.payload);
      });

      await mq.publish("device.commands.device-001", {
        messageId: "cmd_123",
        deviceId: "device-001",
        command: "restart",
        params: {},
        sentAt: new Date().toISOString(),
      });

      // Allow async processing
      await new Promise((r) => setTimeout(r, 10));
      expect(received).toHaveLength(1);
      expect((received[0] as { command: string }).command).toBe("restart");
    });

    it("should generate unique message IDs", () => {
      const id1 = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const id2 = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      expect(id1).not.toBe(id2);
    });
  });

  describe("get_device_status", () => {
    it("should return device status from cache", async () => {
      const event: DeviceEvent = {
        deviceId: "device-001",
        status: "online",
        temperature: 25.5,
        timestamp: new Date().toISOString(),
      };

      await cache.set("device:device-001:status", event, 3600_000);
      const status = await cache.get<DeviceEvent>("device:device-001:status");

      expect(status).not.toBeNull();
      expect(status?.status).toBe("online");
      expect(status?.temperature).toBe(25.5);
    });

    it("should return null for unknown device", async () => {
      const status = await cache.get("device:unknown:status");
      expect(status).toBeNull();
    });
  });

  describe("device event consumer", () => {
    it("should store device event in cache when received via MQ", async () => {
      // Register consumer
      mq.subscribe("device.events", async (message) => {
        const event = message.payload as DeviceEvent;
        await cache.set(`device:${event.deviceId}:status`, event, 3600_000);
      });

      // Publish event
      const event: DeviceEvent = {
        deviceId: "sensor-42",
        status: "online",
        temperature: 22.3,
        humidity: 65,
        timestamp: new Date().toISOString(),
      };

      await mq.publish("device.events", event);

      // Allow async processing
      await new Promise((r) => setTimeout(r, 20));

      const stored = await cache.get<DeviceEvent>("device:sensor-42:status");
      expect(stored).not.toBeNull();
      expect(stored?.status).toBe("online");
      expect(stored?.temperature).toBe(22.3);
    });

    it("should handle multiple devices independently", async () => {
      mq.subscribe("device.events", async (message) => {
        const event = message.payload as DeviceEvent;
        await cache.set(`device:${event.deviceId}:status`, event, 3600_000);
      });

      await mq.publish("device.events", { deviceId: "d1", status: "online", timestamp: "" });
      await mq.publish("device.events", { deviceId: "d2", status: "offline", timestamp: "" });

      await new Promise((r) => setTimeout(r, 20));

      const d1 = await cache.get<DeviceEvent>("device:d1:status");
      const d2 = await cache.get<DeviceEvent>("device:d2:status");

      expect(d1?.status).toBe("online");
      expect(d2?.status).toBe("offline");
    });
  });
});
