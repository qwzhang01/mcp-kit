/**
 * ts-iot-events: IoT Event Processing MCP Server
 *
 * Tools:
 * - send_command: Publish a command to a device via MQ
 * - get_device_status: Get the latest device status from Cache
 *
 * Background:
 * - @Subscribe consumer listens for device events and stores status in Cache
 */

import "reflect-metadata";
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import { InMemoryCacheClient, InMemoryMessageQueue } from "@mcp-kit/core";
import { z } from "zod";

// ─── In-memory implementations (replace with real Kafka + Redis in production) ─

const cache = new InMemoryCacheClient();
const mq = new InMemoryMessageQueue();

// ─── Device Event Consumer ────────────────────────────────────────────────────

interface DeviceEvent {
  deviceId: string;
  status: "online" | "offline" | "error";
  temperature?: number;
  humidity?: number;
  timestamp: string;
}

// Subscribe to device events and store in cache
mq.subscribe("device.events", async (message) => {
  const event = message.payload as DeviceEvent;
  await cache.set(`device:${event.deviceId}:status`, event, 3600_000); // 1 hour TTL
  console.log(`[IoT] Device ${event.deviceId} status updated: ${event.status}`);
});

// ─── Tools ────────────────────────────────────────────────────────────────────

@Tool({ description: "Send a command to an IoT device" })
async function send_command(
  @Param(z.string().min(1), { description: "Device ID" }) deviceId: string,
  @Param(
    z.enum(["restart", "update", "calibrate", "shutdown"]),
    { description: "Command to send" }
  )
  command: "restart" | "update" | "calibrate" | "shutdown",
  @Param(z.record(z.unknown()).optional(), { description: "Additional command parameters" })
  params?: Record<string, unknown>
): Promise<{ messageId: string; deviceId: string; command: string; sentAt: string }> {
  const messageId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sentAt = new Date().toISOString();

  await mq.publish(`device.commands.${deviceId}`, {
    messageId,
    deviceId,
    command,
    params: params ?? {},
    sentAt,
  });

  return { messageId, deviceId, command, sentAt };
}

@Tool({ description: "Get the latest status of an IoT device" })
async function get_device_status(
  @Param(z.string().min(1), { description: "Device ID" }) deviceId: string
): Promise<DeviceEvent | { error: string }> {
  const status = await cache.get<DeviceEvent>(`device:${deviceId}:status`);

  if (!status) {
    return { error: `No status found for device "${deviceId}". The device may not have reported yet.` };
  }

  return status;
}

@Tool({ description: "Simulate a device event (for testing)" })
async function simulate_device_event(
  @Param(z.string().min(1), { description: "Device ID" }) deviceId: string,
  @Param(z.enum(["online", "offline", "error"]), { description: "Device status" })
  status: "online" | "offline" | "error",
  @Param(z.number().optional(), { description: "Temperature reading" }) temperature?: number,
  @Param(z.number().optional(), { description: "Humidity reading" }) humidity?: number
): Promise<{ published: boolean; event: DeviceEvent }> {
  const event: DeviceEvent = {
    deviceId,
    status,
    temperature,
    humidity,
    timestamp: new Date().toISOString(),
  };

  await mq.publish("device.events", event);
  return { published: true, event };
}

// ─── Application ──────────────────────────────────────────────────────────────

const app = new McpApplication("ts-iot-events");
app.registerTool(send_command);
app.registerTool(get_device_status);
app.registerTool(simulate_device_event);

await app.run();
