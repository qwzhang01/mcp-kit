/**
 * mcp-kit add — dependency management for MCP server projects.
 *
 * Usage:
 *   mcp-kit add <package>         - Add a dependency
 *   mcp-kit add -D <package>      - Add a dev dependency
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// ─── Package manager detection ────────────────────────────────────────────────

type PackageManager = "pnpm" | "yarn" | "npm";

function detectPackageManager(cwd: string): PackageManager {
  if (existsSync(join(cwd, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(cwd, "yarn.lock"))) return "yarn";
  return "npm";
}

function getInstallArgs(pm: PackageManager, pkg: string, isDev: boolean): string[] {
  switch (pm) {
    case "pnpm":
      return ["add", ...(isDev ? ["-D"] : []), pkg];
    case "yarn":
      return ["add", ...(isDev ? ["--dev"] : []), pkg];
    case "npm":
    default:
      return ["install", ...(isDev ? ["--save-dev"] : ["--save"]), pkg];
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export async function runAdd(pkg: string, options: { dev?: boolean } = {}): Promise<void> {
  const cwd = process.cwd();

  // Verify we're in a project directory
  if (!existsSync(join(cwd, "package.json"))) {
    console.error("❌ No package.json found. Are you in a project directory?");
    process.exit(1);
  }

  const pm = detectPackageManager(cwd);
  const args = getInstallArgs(pm, pkg, options.dev ?? false);

  console.log(`[mcp-kit add] using ${pm} to install ${pkg}${options.dev ? " (dev)" : ""}...`);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(pm, args, {
      cwd,
      stdio: "inherit",
    });

    child.on("exit", (code) => {
      if (code === 0) {
        console.log(`\n✅ Added ${pkg}`);
        resolve();
      } else {
        console.error(`\n❌ Failed to add ${pkg} (exit code ${code ?? "unknown"})`);
        reject(new Error(`Package install failed`));
      }
    });

    child.on("error", (err) => {
      console.error(`\n❌ Failed to run ${pm}: ${err.message}`);
      reject(err);
    });
  });
}
