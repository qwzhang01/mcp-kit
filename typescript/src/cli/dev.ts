/**
 * mcp-kit dev — development server with file watching and auto-restart.
 */
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import chokidar from "chokidar";

// ─── tsx detection ────────────────────────────────────────────────────────────

function findTsx(): string | null {
  // Check local node_modules/.bin/tsx first
  const localTsx = join(process.cwd(), "node_modules", ".bin", "tsx");
  if (existsSync(localTsx)) return localTsx;

  // Try global tsx via PATH
  try {
    execSync("tsx --version", { stdio: "ignore" });
    return "tsx";
  } catch {
    return null;
  }
}

// ─── Process management ───────────────────────────────────────────────────────

let child: ChildProcess | null = null;
let restartTimer: ReturnType<typeof setTimeout> | null = null;

function startProcess(tsxBin: string, entry: string): void {
  if (child) {
    child.kill("SIGTERM");
    child = null;
  }

  const entryPath = resolve(process.cwd(), entry);
  console.log(`[mcp-kit dev] starting: ${tsxBin} ${entryPath}`);

  child = spawn(tsxBin, [entryPath], {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "development" },
  });

  child.on("exit", (code) => {
    if (code !== null && code !== 0) {
      console.error(`[mcp-kit dev] process exited with code ${code}`);
    }
  });
}

function scheduleRestart(tsxBin: string, entry: string, changedFile: string): void {
  if (restartTimer) {
    clearTimeout(restartTimer);
  }
  restartTimer = setTimeout(() => {
    console.log(`[mcp-kit dev] restarting... (changed: ${changedFile})`);
    startProcess(tsxBin, entry);
  }, 500);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export async function runDev(entry: string): Promise<void> {
  // Detect tsx
  const tsxBin = findTsx();
  if (!tsxBin) {
    console.error(
      "[mcp-kit dev] Error: tsx is not installed.\n" +
        "Install it with: npm install -D tsx\n" +
        "Then run: mcp-kit dev"
    );
    process.exit(1);
  }

  const watchGlob = "src/**/*.ts";
  console.log(`[mcp-kit dev] watching ${watchGlob}`);

  // Start initial process
  startProcess(tsxBin, entry);

  // Watch for file changes
  const watcher = chokidar.watch(watchGlob, {
    cwd: process.cwd(),
    ignoreInitial: true,
    persistent: true,
  });

  watcher.on("change", (filePath) => {
    scheduleRestart(tsxBin, entry, filePath);
  });

  watcher.on("add", (filePath) => {
    scheduleRestart(tsxBin, entry, filePath);
  });

  watcher.on("unlink", (filePath) => {
    scheduleRestart(tsxBin, entry, filePath);
  });

  // Graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n[mcp-kit dev] shutting down...");
    if (restartTimer) clearTimeout(restartTimer);
    if (child) child.kill("SIGTERM");
    void watcher.close();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    if (restartTimer) clearTimeout(restartTimer);
    if (child) child.kill("SIGTERM");
    void watcher.close();
    process.exit(0);
  });
}
