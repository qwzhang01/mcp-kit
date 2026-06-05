import { defineConfig } from "tsup";

export default defineConfig([
  // Core library
  {
    entry: ["src/index.ts"],
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    clean: true,
    splitting: false,
    treeshake: true,
    target: "node18",
    external: ["playwright", "playwright-core", "chromium-bidi", "pg", "mysql2", "ioredis", "kafkajs", "amqplib", "prom-client", "@qdrant/js-client-rest", "openai"],
    esbuildOptions(options) {
      options.define = {
        "process.env.NODE_ENV": '"production"',
      };
    },
  },
  // CLI tool (ESM only, with shebang)
  {
    entry: ["src/cli/index.ts"],
    format: ["esm"],
    dts: true,
    sourcemap: true,
    splitting: false,
    treeshake: true,
    target: "node18",
    outDir: "dist/cli",
    external: ["playwright", "playwright-core", "chromium-bidi", "pg", "mysql2", "ioredis", "kafkajs", "amqplib", "prom-client", "@qdrant/js-client-rest", "openai"],
    banner: {
      js: "#!/usr/bin/env node",
    },
    esbuildOptions(options) {
      options.define = {
        "process.env.NODE_ENV": '"production"',
      };
    },
  },
]);
