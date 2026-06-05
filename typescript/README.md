# @mcp-kit/core

> TypeScript framework for building MCP (Model Context Protocol) servers — declarative tools, middleware pipeline, IoC container, and a zero-transport testing toolkit.

[![npm version](https://img.shields.io/npm/v/@mcp-kit/core)](https://www.npmjs.com/package/@mcp-kit/core)
[![Node.js](https://img.shields.io/node/v/@mcp-kit/core)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Table of Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Core Concepts](#core-concepts)
- [API Reference](#api-reference)
  - [Decorators](#decorators)
  - [Class Decorators](#class-decorators)
  - [McpApplication](#mcpapplication)
  - [Middleware](#middleware)
  - [IoC Container](#ioc-container)
  - [Testing](#testing)
  - [Errors](#errors)
- [CLI](#cli)
- [mcp.yaml Configuration](#mcpyaml-configuration)
- [Examples](#examples)
- [tsconfig Requirements](#tsconfig-requirements)

---

## Installation

```bash
npm install @mcp-kit/core reflect-metadata zod
```

> **Peer dependencies**: `reflect-metadata` must be imported **once** at the entry point of your application.

---

## Quick Start

```ts
// src/index.ts
import "reflect-metadata";
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import { z } from "zod";

// 1. Define a tool function
export async function echo(msg: string): Promise<string> {
  return `echo: ${msg}`;
}

// 2. Apply decorators (bundler-compatible manual style)
Param(z.string().min(1), { description: "Message to echo" })(echo, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echo);

// 3. Create application and register the tool
const app = new McpApplication("hello-world");
app.registerTool(echo);

// 4. Start the MCP server (Stdio transport)
await app.run();
```

---

## Core Concepts

```
┌─────────────────────────────────────────────────────┐
│                   McpApplication                    │
│                                                     │
│  registerTool()  ──►  ToolDescriptor (JSON Schema)  │
│  register()      ──►  IoC Container (singleton)     │
│  use()           ──►  Middleware Pipeline (onion)   │
│  run()           ──►  MCP Stdio Server              │
└─────────────────────────────────────────────────────┘

Call flow:
  LLM → MCP Server → MiddlewarePipeline → Tool Function
                          │
                    ValidationMiddleware (order=100)
                    YourMiddleware       (order=200+)
```

- **`@Tool`** — marks a function as an MCP tool, generates `input_schema` from `@Param` decorators
- **`@Param`** — binds a Zod schema to a parameter; drives both JSON Schema generation and runtime validation
- **`@Inject`** — marks a parameter for IoC injection (excluded from `input_schema`)
- **`@Component`** — registers a class in the global container as a singleton
- **`MiddlewarePipeline`** — onion-model pipeline; lower `order` = outer layer
- **`McpTestContext`** — call tools directly in tests without any transport

---

## API Reference

### Decorators

#### `@Tool(options: ToolOptions)`

Marks an async function as an MCP tool.

```ts
interface ToolOptions {
  name?: string;        // Explicit snake_case name. Default: camelCase → snake_case of function name
  description: string;  // Required. Human-readable description shown to the LLM
  tags?: string[];      // Optional categorization tags
}
```

```ts
Tool({ description: "Get an order by ID", tags: ["orders"] })(getOrder);
```

#### `@Param(schema: ZodTypeAny, options?: ParamOptions)`

Binds a Zod schema to a positional parameter. Parameters decorated with `@Param` appear in the tool's `input_schema`.

```ts
interface ParamOptions {
  description?: string; // Human-readable description for this parameter
}
```

```ts
// Parameter at index 0
Param(z.string().regex(/^O\d{10}$/), { description: "Order ID" })(fn, undefined, 0);

// Optional parameter with default
Param(z.number().int().min(1).max(100).default(10))(fn, undefined, 1);
```

> **Validation**: `@Param` schemas are automatically composed into a `ValidationMiddleware` that runs before your tool. Zod defaults and coercions are applied.

#### `@Inject()`

Marks a parameter as a dependency injection target. Injected parameters are **not** included in `input_schema`.

```ts
// Parameter at index 1 will be resolved from the IoC container
Reflect.defineMetadata("design:paramtypes", [undefined, OrderRepository], fn);
Inject()(fn, undefined, 1);
```

#### `@Component()`

Registers a class in the global IoC container as a singleton.

```ts
@Component()
class OrderRepository {
  findById(id: string) { /* ... */ }
}
```

---

### McpApplication

```ts
class McpApplication {
  constructor(name: string, options?: McpApplicationOptions)
  static fromConfig(path: string, options?: McpApplicationOptions): McpApplication
}

interface McpApplicationOptions {
  disableValidation?: boolean;  // Disable built-in ValidationMiddleware (default: false)
  shutdownTimeoutMs?: number;   // Graceful shutdown timeout in ms (default: 30000)
}
```

#### Registration

| Method | Description |
|--------|-------------|
| `registerTool(fn)` | Register a `@Tool`-decorated function |
| `register(Class)` | Register a class in the IoC container (singleton) |
| `registerValue(token, value)` | Register a raw value/instance by token |
| `use(middleware)` | Add a custom middleware to the pipeline |

#### Lifecycle

| Method | Description |
|--------|-------------|
| `onReady(handler)` | Called after the server connects to transport |
| `onShutdown(handler)` | Called on `SIGTERM` / `SIGINT` before shutdown |
| `run()` | Start the MCP server with Stdio transport |

#### Introspection

| Method | Description |
|--------|-------------|
| `getToolDescriptor(name)` | Get a registered tool's descriptor |
| `getAllToolDescriptors()` | Get all registered tool descriptors |

#### Config file

```yaml
# mcp.yaml
app:
  name: my-service
server:
  transports: [stdio]
```

```ts
const app = McpApplication.fromConfig("./mcp.yaml");
```

---

### Middleware

Implement the `Middleware` interface to add cross-cutting concerns (auth, logging, tracing, etc.).

```ts
interface Middleware {
  order: number;   // Lower = outer layer (runs first, wraps inner layers)
  name?: string;   // Optional name for tracing
  execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown>;
}
```

**Execution order** (onion model):

```
order=100  ValidationMiddleware  ← outermost
order=200  AuditMiddleware
order=300  YourMiddleware        ← innermost (closest to tool)
           Tool Function         ← center
```

**Example — timing middleware:**

```ts
class TimingMiddleware implements Middleware {
  readonly order = 300;
  readonly name = "TimingMiddleware";

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const start = Date.now();
    try {
      const result = await next();
      process.stderr.write(`[TIMING] ${ctx.tool.name} ${Date.now() - start}ms\n`);
      return result;
    } catch (err) {
      process.stderr.write(`[TIMING] ${ctx.tool.name} ERROR ${Date.now() - start}ms\n`);
      throw err;
    }
  }
}

app.use(new TimingMiddleware());
```

#### `ToolContext`

```ts
interface ToolContext {
  tool: ToolDescriptor;          // Tool metadata and input_schema
  args: Record<string, unknown>; // Parsed arguments (mutable; ValidationMiddleware replaces this)
  traceId: string;               // Auto-generated UUID per request
  user?: UserPrincipal;          // Optional caller identity
}

interface UserPrincipal {
  id: string;
  roles?: string[];
}
```

#### Built-in: `ValidationMiddleware` (order=100)

Automatically added by `McpApplication`. Validates `ctx.args` against the composed Zod schema, then replaces `ctx.args` with the parsed output (includes defaults and coercions).

Throws `MCPKitError(MCPKIT-VAL-001)` on validation failure.

Disable with `new McpApplication("name", { disableValidation: true })`.

---

### IoC Container

```ts
class SimpleContainer {
  register<T>(token: Token, factory: () => T): void  // Register a factory (singleton on first resolve)
  resolve<T>(token: Token): T                        // Resolve an instance
  has(token: Token): boolean                         // Check if registered
  createChild(): Container                           // Create a child container
}

type Token = Function | string | symbol;
```

**Global container helpers:**

```ts
import { getGlobalContainer, resetGlobalContainer } from "@mcp-kit/core";

// Get the global container (shared across the process)
const container = getGlobalContainer();

// Reset in tests to avoid state leakage between test suites
resetGlobalContainer();
```

---

### Testing

`McpTestContext` lets you call tools directly without any MCP transport. It supports mock injection, user identity simulation, and middleware tracing.

```ts
class McpTestContext {
  static withApp(app: McpApplication): McpTestContext
  mock<T>(token: Token, instance: T): this          // Override a dependency
  asUser(principal: UserPrincipal): this             // Set caller identity
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>
  middlewareTrace: string[]                          // Names from last callTool()
}
```

**Example:**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { McpTestContext, resetGlobalContainer } from "@mcp-kit/core";
import { app } from "../src/index.js";

describe("getOrder", () => {
  let ctx: McpTestContext;

  beforeEach(() => {
    resetGlobalContainer();
    ctx = McpTestContext.withApp(app);
    ctx.mock(OrderRepository, {
      findById: async (id: string) => ({ id, status: "PAID" }),
    });
  });

  it("returns order for valid ID", async () => {
    const result = await ctx.callTool("get_order", { orderId: "O1234567890" });
    expect(result).toMatchObject({ id: "O1234567890", status: "PAID" });
  });

  it("rejects invalid ID format", async () => {
    await expect(ctx.callTool("get_order", { orderId: "bad" }))
      .rejects.toMatchObject({ code: "MCPKIT-VAL-001" });
  });

  it("supports user identity", async () => {
    ctx.asUser({ id: "user-1", roles: ["admin"] });
    const result = await ctx.callTool("get_order", { orderId: "O1234567890" });
    expect(result).toBeDefined();
  });
});
```

---

### Errors

All framework errors extend `MCPKitError`:

```ts
class MCPKitError extends Error {
  code: ErrorCode;      // Structured error code (e.g. "MCPKIT-VAL-001")
  details?: unknown;    // Additional context (e.g. Zod issues array)
  cause?: Error;        // Original error
}
```

| Code | Constant | Description |
|------|----------|-------------|
| `MCPKIT-CORE-001` | `TOOL_NAME_CONFLICT` | Duplicate tool name registered |
| `MCPKIT-CORE-002` | `TOOL_DESCRIPTION_MISSING` | `@Tool` missing `description` |
| `MCPKIT-CORE-003` | `DEPENDENCY_NOT_REGISTERED` | IoC token not found |
| `MCPKIT-CORE-004` | `TOOL_NOT_FOUND` | Tool name not registered |
| `MCPKIT-CFG-001` | `CONFIG_FILE_NOT_FOUND` | `mcp.yaml` not found |
| `MCPKIT-VAL-001` | `VALIDATION_FAILED` | Zod validation failed |

```ts
import { MCPKitError, ErrorCodes } from "@mcp-kit/core";

try {
  await ctx.callTool("get_order", { orderId: "bad" });
} catch (err) {
  if (err instanceof MCPKitError && err.code === ErrorCodes.VALIDATION_FAILED) {
    console.error("Validation failed:", err.details);
  }
}
```

---

## Class Decorators

Organize related tools into a class using `@McpTools` and `@McpTool`:

```ts
import "reflect-metadata";
import { z } from "zod";
import { McpTools, McpTool, McpParam, McpInject, McpApplication } from "@mcp-kit/core";
import { OrderRepository } from "./repositories/order.repository.js";

export class OrderTools {
  async getOrder(orderId: string, repo: OrderRepository) {
    return repo.findById(orderId);
  }

  async listOrders(status: string | undefined, repo: OrderRepository) {
    return repo.findAll(status);
  }
}

// Apply decorators manually (bundler-compatible)
McpTools()(OrderTools);

McpParam(z.string(), { description: "Order ID" })(OrderTools.prototype.getOrder, undefined, 0);
McpInject()(OrderTools.prototype.getOrder, undefined, 1);
McpTool({ description: "Get an order by ID", tags: ["orders"] })(OrderTools.prototype.getOrder);

McpParam(z.string().optional())(OrderTools.prototype.listOrders, undefined, 0);
McpInject()(OrderTools.prototype.listOrders, undefined, 1);
McpTool({ description: "List all orders", tags: ["orders"] })(OrderTools.prototype.listOrders);

// Register all tools at once
const app = new McpApplication("order-service");
app.register(OrderRepository);
app.registerTools(OrderTools); // scans all @McpTool methods
await app.run();
```

### Class Decorator API

| Decorator | Equivalent | Description |
|-----------|-----------|-------------|
| `@McpTools()` | — | Marks a class as a tool container |
| `@McpTool(options)` | `@Tool(options)` | Marks a method as an MCP tool |
| `@McpParam(schema, opts?)` | `@Param(schema, opts?)` | Marks a parameter as tool input |
| `@McpInject()` | `@Inject()` | Marks a parameter for IoC injection |

### `app.registerTools(ClassConstructor)`

Scans all methods decorated with `@McpTool` and registers them. Throws `MCPKIT-CORE-005` if the class is not decorated with `@McpTools`.

---

## CLI

Install globally or use via `npx`:

```bash
npm install -g @mcp-kit/core
# or
npx mcp-kit --help
```

### `mcp-kit init`

Interactively scaffold a new MCP server project:

```bash
mkdir my-service && cd my-service
mcp-kit init
```

Generates:
- `package.json` (with `@mcp-kit/core` dependency)
- `tsconfig.json` (with `experimentalDecorators: true`)
- `mcp.yaml` (with `app.name` and tool registration)
- `src/index.ts` (startup code)
- `src/tools/hello.tools.ts` (example `@McpTools` class)

### `mcp-kit dev [entry]`

Start a development server with file watching and auto-restart:

```bash
mcp-kit dev              # watches src/**/*.ts, restarts on change
mcp-kit dev src/server.ts  # custom entry point
```

Requires `tsx` to be installed:
```bash
npm install -D tsx
```

---

## mcp.yaml Configuration

Full configuration schema:

```yaml
app:
  name: my-service
  version: "1.0.0"

server:
  transports:
    - stdio

# Register tool classes (@McpTools) or individual functions
tools:
  - class: "./dist/tools/order.tools.js#OrderTools"
  - function: "./dist/tools/echo.tool.js#echo"

# Middleware (instantiated with no-arg constructor)
middleware:
  - class: "./dist/middleware/audit.middleware.js#AuditMiddleware"

# IoC container components
container:
  - class: "./dist/repositories/order.repository.js#OrderRepository"
```

Load with:

```ts
import { McpApplication } from "@mcp-kit/core";

const app = await McpApplication.fromConfig("mcp.yaml");
await app.run();
```

### Module specifier format

All `class` and `function` fields use the format `"./path/to/compiled.js#ExportName"`:
- Path is relative to the `mcp.yaml` file location
- Must point to **compiled JS** files (not `.ts` source)
- `#ExportName` is the named export from the module

### Error codes for config loading

| Code | Constant | Description |
|------|----------|-------------|
| `MCPKIT-CFG-001` | `CONFIG_FILE_NOT_FOUND` | Config file path does not exist |
| `MCPKIT-CFG-002` | `MODULE_PATH_INVALID` | Module path cannot be loaded |
| `MCPKIT-CFG-003` | `EXPORT_NOT_FOUND` | Named export not found in module |
| `MCPKIT-CFG-004` | `MIDDLEWARE_INIT_FAILED` | Middleware constructor threw an error |

---

## Examples

| Example | Description |
|---------|-------------|
| [`examples/ts-hello-world`](./examples/ts-hello-world) | Minimal: `@Tool` + `@Param` + `McpApplication` |
| [`examples/ts-order-service`](./examples/ts-order-service) | Full: `@Inject`, custom middleware, `McpTestContext` |

Run an example:

```bash
cd examples/ts-hello-world
npm install
npm run build
node dist/index.js
```

---

## tsconfig Requirements

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "strict": true
  }
}
```

> `emitDecoratorMetadata: true` is required for `@Inject` to resolve parameter types at runtime.
