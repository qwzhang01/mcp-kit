/**
 * mcp-kit build — production build for MCP server projects.
 *
 * Detects the build tool (tsup or tsc) and runs the appropriate build command.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// ─── Build tool detection ─────────────────────────────────────────────────────

type PackageJson = {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
};

function detectBuildTool(cwd: string): "tsup" | "tsc" {
  const pkgPath = join(cwd, "package.json");
  if (!existsSync(pkgPath)) return "tsc";

  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as PackageJson;
    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    };
    if (allDeps["tsup"]) return "tsup";
  } catch {
    // ignore
  }
  return "tsc";
}

function findBin(cwd: string, name: string): string {
  const local = join(cwd, "node_modules", ".bin", name);
  if (existsSync(local)) return local;
  return name;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export async function runBuild(options: { watch?: boolean } = {}): Promise<void> {
  const cwd = process.cwd();
  const tool = detectBuildTool(cwd);
  const bin = findBin(cwd, tool);

  const args: string[] = [];
  if (tool === "tsup" && options.watch) {
    args.push("--watch");
  }

  console.log(`[mcp-kit build] using ${tool}${options.watch ? " (watch mode)" : ""}...`);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd,
      stdio: "inherit",
      env: { ...process.env, NODE_ENV: "production" },
    });

    child.on("exit", (code) => {
      if (code === 0) {
        console.log(`\n✅ Build complete!`);
        resolve();
      } else {
        console.error(`\n❌ Build failed with exit code ${code ?? "unknown"}`);
        reject(new Error(`Build failed with exit code ${code ?? "unknown"}`));
      }
    });

    child.on("error", (err) => {
      console.error(`\n❌ Failed to run ${tool}: ${err.message}`);
      console.error(`Make sure ${tool} is installed: npm install -D ${tool}`);
      reject(err);
    });
  });
}
