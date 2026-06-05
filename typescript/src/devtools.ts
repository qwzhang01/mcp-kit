/**
 * DevTools integration for McpApplication.
 *
 * Provides a lightweight, optional interface for:
 * - Real-time performance metrics collection
 * - Application lifecycle event emission
 * - Config hot-reload notifications
 * - Debug endpoint exposure (HTTP on a local port)
 *
 * Design principles:
 * - Zero external dependencies (uses Node.js built-ins only)
 * - Opt-in via McpApplicationOptions.devTools
 * - No-op when disabled — zero overhead in production
 */
import { EventEmitter } from "node:events";
import { createServer, type Server as HttpServer } from "node:http";
import { watch, type FSWatcher } from "node:fs";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DevToolsOptions {
  /** Enable DevTools (default: false) */
  enabled?: boolean;
  /** HTTP port for the debug endpoint (default: 6789) */
  port?: number;
  /** Enable config file hot-reload watching (default: true when enabled) */
  hotReload?: boolean;
  /** Path to the config file to watch (default: "mcp.yaml") */
  configPath?: string;
}

export interface ToolCallMetric {
  toolName: string;
  durationMs: number;
  success: boolean;
  timestamp: number;
  error?: string;
}

export interface DevToolsSnapshot {
  appName: string;
  appVersion: string;
  status: "starting" | "ready" | "shutting_down" | "stopped";
  uptime: number;
  tools: string[];
  metrics: {
    totalCalls: number;
    successCalls: number;
    errorCalls: number;
    avgDurationMs: number;
    recentCalls: ToolCallMetric[];
  };
  config?: Record<string, unknown>;
}

// ─── DevToolsManager ─────────────────────────────────────────────────────────

/**
 * Manages DevTools lifecycle, metrics, and the debug HTTP endpoint.
 */
export class DevToolsManager extends EventEmitter {
  private readonly options: Required<DevToolsOptions>;
  private httpServer: HttpServer | null = null;
  private configWatcher: FSWatcher | null = null;
  private startTime = Date.now();

  // Metrics state
  private totalCalls = 0;
  private successCalls = 0;
  private errorCalls = 0;
  private totalDurationMs = 0;
  private readonly recentCalls: ToolCallMetric[] = [];
  private readonly MAX_RECENT = 50;

  // App state
  private appName = "unknown";
  private appVersion = "0.0.0";
  private registeredTools: string[] = [];
  private status: DevToolsSnapshot["status"] = "starting";
  private lastConfig: Record<string, unknown> | undefined;

  constructor(options: DevToolsOptions = {}) {
    super();
    this.options = {
      enabled: options.enabled ?? false,
      port: options.port ?? 6789,
      hotReload: options.hotReload ?? true,
      configPath: options.configPath ?? "mcp.yaml",
    };
  }

  get isEnabled(): boolean {
    return this.options.enabled;
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  init(appName: string, appVersion: string, tools: string[]): void {
    if (!this.isEnabled) return;
    this.appName = appName;
    this.appVersion = appVersion;
    this.registeredTools = tools;
    this.startTime = Date.now();
    this.status = "starting";
    this.emit("init", { appName, appVersion, tools });
  }

  notifyReady(): void {
    if (!this.isEnabled) return;
    this.status = "ready";
    this.emit("ready", this.getSnapshot());
    this._startHttpServer();
    if (this.options.hotReload) {
      this._startConfigWatcher();
    }
  }

  notifyShutdown(): void {
    if (!this.isEnabled) return;
    this.status = "shutting_down";
    this.emit("shutdown", { timestamp: Date.now() });
    this._stopHttpServer();
    this._stopConfigWatcher();
  }

  // ─── Metrics ────────────────────────────────────────────────────────────────

  recordToolCall(metric: ToolCallMetric): void {
    if (!this.isEnabled) return;
    this.totalCalls++;
    if (metric.success) {
      this.successCalls++;
    } else {
      this.errorCalls++;
    }
    this.totalDurationMs += metric.durationMs;

    // Keep a rolling window of recent calls
    this.recentCalls.push(metric);
    if (this.recentCalls.length > this.MAX_RECENT) {
      this.recentCalls.shift();
    }

    this.emit("toolCall", metric);
  }

  // ─── Snapshot ───────────────────────────────────────────────────────────────

  getSnapshot(): DevToolsSnapshot {
    return {
      appName: this.appName,
      appVersion: this.appVersion,
      status: this.status,
      uptime: Date.now() - this.startTime,
      tools: [...this.registeredTools],
      metrics: {
        totalCalls: this.totalCalls,
        successCalls: this.successCalls,
        errorCalls: this.errorCalls,
        avgDurationMs:
          this.totalCalls > 0
            ? Math.round(this.totalDurationMs / this.totalCalls)
            : 0,
        recentCalls: [...this.recentCalls],
      },
      config: this.lastConfig,
    };
  }

  // ─── HTTP debug endpoint ─────────────────────────────────────────────────────

  private _startHttpServer(): void {
    if (this.httpServer) return;

    this.httpServer = createServer((req, res) => {
      const url = req.url ?? "/";

      // CORS for local UI
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Content-Type", "application/json");

      if (url === "/" || url === "/status") {
        res.writeHead(200);
        res.end(JSON.stringify(this.getSnapshot(), null, 2));
      } else if (url === "/tools") {
        res.writeHead(200);
        res.end(JSON.stringify({ tools: this.registeredTools }, null, 2));
      } else if (url === "/metrics") {
        res.writeHead(200);
        res.end(JSON.stringify(this.getSnapshot().metrics, null, 2));
      } else if (url === "/config") {
        res.writeHead(200);
        res.end(JSON.stringify({ config: this.lastConfig ?? null }, null, 2));
      } else {
        res.writeHead(404);
        res.end(JSON.stringify({ error: "Not found" }));
      }
    });

    this.httpServer.listen(this.options.port, "127.0.0.1", () => {
      console.error(
        `[mcp-kit devtools] Debug endpoint: http://127.0.0.1:${this.options.port}/status`
      );
    });

    this.httpServer.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        console.error(
          `[mcp-kit devtools] Port ${this.options.port} in use, debug endpoint disabled`
        );
      }
    });
  }

  private _stopHttpServer(): void {
    if (!this.httpServer) return;
    this.httpServer.close();
    this.httpServer = null;
  }

  // ─── Config hot-reload ───────────────────────────────────────────────────────

  private _startConfigWatcher(): void {
    const configPath = this.options.configPath;

    // Load initial config
    this._reloadConfig(configPath);

    try {
      this.configWatcher = watch(configPath, { persistent: false }, (event) => {
        if (event === "change") {
          this._reloadConfig(configPath);
        }
      });
    } catch {
      // Config file may not exist yet — that's fine
    }
  }

  private _reloadConfig(configPath: string): void {
    try {
      const raw = readFileSync(configPath, "utf-8");
      const config = yaml.load(raw) as Record<string, unknown>;
      this.lastConfig = config;
      this.emit("configReloaded", { config, timestamp: Date.now() });
      console.error(`[mcp-kit devtools] Config reloaded from ${configPath}`);
    } catch {
      // File not found or parse error — ignore silently
    }
  }

  private _stopConfigWatcher(): void {
    if (!this.configWatcher) return;
    this.configWatcher.close();
    this.configWatcher = null;
  }
}

// ─── Singleton no-op instance ─────────────────────────────────────────────────

/** A disabled DevToolsManager that is a no-op for all operations. */
export const NOOP_DEVTOOLS = new DevToolsManager({ enabled: false });
