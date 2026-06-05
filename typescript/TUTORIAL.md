# @mcp-kit/core 完全教程

> TypeScript 框架，用于构建 MCP（Model Context Protocol）服务器——声明式工具、中间件管道、IoC 容器、零传输测试工具包。

---

## 目录

- [一、mcp-kit 是什么](#一mcp-kit-是什么)
- [二、环境准备](#二环境准备)
- [三、5 分钟上手：Hello World](#三5-分钟上手hello-world)
- [四、核心概念](#四核心概念)
- [五、HTTP 传输：远程访问](#五http-传输远程访问)
- [六、依赖注入 + 自定义中间件](#六依赖注入--自定义中间件)
- [七、类装饰器风格（@McpTools）](#七类装饰器风格mcptools)
- [八、YAML 配置驱动](#八yaml-配置驱动)
- [九、集成模块实战](#九集成模块实战)
  - [9.1 IoT 事件处理（Cache + MQ）](#91-iot-事件处理cache--mq)
  - [9.2 网页爬虫（Browser Integration）](#92-网页爬虫browser-integration)
  - [9.3 知识库助手（Vector + LLM + FileSystem）](#93-知识库助手vector--llm--filesystem)
- [十、测试：零传输直接调用](#十测试零传输直接调用)
- [十一、内置中间件速查](#十一内置中间件速查)
- [十二、CLI 工具](#十二cli-工具)
- [十三、开发与调试技巧](#十三开发与调试技巧)
- [十四、错误码速查](#十四错误码速查)
- [十五、学习路径](#十五学习路径)
- [十六、常见问题](#十六常见问题)

---

## 一、mcp-kit 是什么

`@mcp-kit/core` 是一个 TypeScript 框架，用来构建 MCP（Model Context Protocol）服务器。它的设计灵感来自 Spring Boot，核心理念是：**你只管写业务逻辑，框架帮你搞定鉴权、限流、审计、依赖注入等基础设施**。

```
┌─────────────────────────────────────────────────────┐
│                   McpApplication                    │
│                                                     │
│  registerTool()  ──►  ToolDescriptor (JSON Schema)  │
│  register()      ──►  IoC Container (singleton)     │
│  use()           ──►  Middleware Pipeline (onion)   │
│  run()           ──►  MCP Server (Stdio/HTTP/SSE)   │
└─────────────────────────────────────────────────────┘

调用链路：
  LLM → MCP Server → MiddlewarePipeline → Tool Function
                          │
                    ObservabilityMiddleware (order=5)
                    AuthMiddleware         (order=10)
                    AuditMiddleware        (order=15)
                    RateLimitMiddleware    (order=20)
                    SandboxMiddleware      (order=25)
                    ValidationMiddleware   (order=100)
```

### 核心能力一览

| 能力 | 说明 |
|------|------|
| **声明式工具定义** | `@Tool` + `@Param` 装饰器，自动生成 `input_schema` |
| **中间件管道** | 洋葱模型，内置鉴权/限流/审计/沙箱/可观测 |
| **IoC 容器** | `@Inject` 依赖注入，`@Component` 自动注册 |
| **零传输测试** | `McpTestContext` 无需启动 MCP 传输层直接测试 |
| **YAML 配置驱动** | `mcp.yaml` 声明工具/中间件/容器组件 |
| **多种传输** | Stdio / StreamableHttp / SSE 三种传输适配器 |
| **集成模块** | Browser / Cache / MQ / Vector / LLM / FileSystem / DB |

---

## 二、环境准备

### 2.1 前置要求

- **Node.js** >= 18
- **pnpm**（推荐）或 npm
- **TypeScript** >= 5.0

### 2.2 快速脚手架

最简单的方式——用 CLI 一键生成项目：

```bash
# 全局安装
npm install -g @mcp-kit/core

# 创建项目
mkdir my-mcp-server && cd my-mcp-server
mcp-kit init
```

CLI 会交互式地帮你生成：
- `package.json` — 含 `@mcp-kit/core` 依赖
- `tsconfig.json` — 含 `experimentalDecorators: true`
- `mcp.yaml` — 配置文件
- `src/index.ts` — 启动入口
- `src/tools/hello.tools.ts` — 示例工具

### 2.3 手动搭建

如果你想手动搭建：

```bash
# 1. 初始化项目
mkdir my-mcp-server && cd my-mcp-server
npm init -y

# 2. 安装依赖
npm install @mcp-kit/core reflect-metadata zod

# 3. 安装开发依赖
npm install -D typescript tsx @types/node vitest
```

然后创建 `tsconfig.json`：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "strict": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

> ⚠️ **必须** 开启 `experimentalDecorators` 和 `emitDecoratorMetadata`，否则装饰器无法工作。

---

## 三、5 分钟上手：Hello World

这是项目中最简单的示例 `examples/ts-hello-world`，只需 39 行代码。

### 3.1 完整代码

```ts
// src/index.ts
/**
 * ts-hello-world: Minimal mcp-kit example
 *
 * Demonstrates:
 * - @Tool decorator
 * - @Param with zod schema
 * - McpApplication startup
 */
import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Tool definition ──────────────────────────────────────────────────────────

/**
 * Echo tool: returns the input message prefixed with "echo: "
 */
export async function echo(msg: string): Promise<string> {
  return `echo: ${msg}`;
}
// Apply decorators manually (compatible with all bundlers)
Param(z.string().min(1), { description: "Message to echo" })(echo, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echo);

// ─── Application setup ────────────────────────────────────────────────────────

const app = new McpApplication("hello-world");

app.registerTool(echo);

app.onReady(() => {
  // stderr so it doesn't interfere with MCP stdio protocol
  process.stderr.write("[hello-world] MCP server ready\n");
});

// Start the server (Stdio transport)
await app.run();
```

### 3.2 核心概念解读

| 概念 | 代码 | 作用 |
|------|------|------|
| **`import "reflect-metadata"`** | 第一行 | 启用运行时类型反射，装饰器的基础 |
| **`@Tool`** | `Tool({ description: "..." })(fn)` | 把普通函数标记为 MCP 工具 |
| **`@Param`** | `Param(z.string())(..., 0)` | 声明第 0 个参数的 Schema，自动生成 `input_schema` |
| **`McpApplication`** | `new McpApplication("name")` | 应用容器，管理工具、中间件、依赖注入 |
| **`app.registerTool(fn)`** | 注册工具 | 把装饰过的函数注册到 MCP Server |
| **`app.run()`** | 启动服务器 | 默认 Stdio 传输，等待 LLM 调用 |

### 3.3 运行 & 测试

```bash
# 开发模式（文件变更自动重启）
npx mcp-kit dev src/index.ts

# 或者直接运行
npx tsx src/index.ts
```

### 3.4 连接 Claude Desktop

在 `~/Library/Application Support/Claude/claude_desktop_config.json` 中添加：

```json
{
  "mcpServers": {
    "hello-world": {
      "command": "node",
      "args": [
        "--loader", "ts-node/esm",
        "/path/to/my-mcp-server/src/index.ts"
      ]
    }
  }
}
```

重启 Claude Desktop 后，即可在对话中调用 `echo` 工具。

---

## 四、核心概念

### 4.1 `@Tool` — 工具声明

```ts
interface ToolOptions {
  name?: string;        // 显式 snake_case 名称。默认: 函数名 camelCase → snake_case
  description: string;  // 必填。LLM 看到的工具描述
  tags?: string[];      // 可选分类标签
}
```

```ts
// 函数名 echo → 工具名 echo
Tool({ description: "Echo a message back to the caller" })(echo);

// 函数名 getOrder → 工具名 get_order
Tool({ description: "Retrieve a single order by its ID", tags: ["orders"] })(getOrder);

// 显式指定工具名
Tool({ name: "my_custom_tool", description: "..." })(someFunction);
```

### 4.2 `@Param` — 参数声明

```ts
interface ParamOptions {
  description?: string; // 参数描述，LLM 可见
}
```

```ts
// 字符串参数，至少 1 个字符
Param(z.string().min(1), { description: "Message to echo" })(echo, undefined, 0);

// 正则校验的字符串
Param(z.string().regex(/^O\d{10}$/, "Order ID must be O followed by 10 digits"), {
  description: "Order ID (format: O followed by 10 digits)",
})(getOrder, undefined, 0);

// 可选枚举参数
Param(
  z.enum(["PAID", "PENDING", "CANCELLED"]).optional(),
  { description: "Filter by order status (optional)" }
)(listOrders, undefined, 0);

// 带默认值的数值参数
Param(z.number().int().min(1).max(100).default(10))(someTool, undefined, 1);
```

> 💡 **校验自动化**：`@Param` 的 Zod Schema 会自动组合为 `ValidationMiddleware`，在工具执行前运行校验、应用默认值和类型转换。

### 4.3 `@Inject` — 依赖注入

`@Inject` 标记的参数从 IoC 容器注入，**不会出现在 `input_schema` 中**。这让 LLM 只需要传业务参数，而 Repository 等基础设施由框架自动注入。

```ts
import { Tool, Param, Inject } from "@mcp-kit/core";
import { OrderRepository, type Order } from "../repositories/order.repository.js";

export async function getOrder(
  orderId: string,        // ← @Param，暴露给 LLM
  repo: OrderRepository   // ← @Inject，从 IoC 容器注入
): Promise<Order | null> {
  return repo.findById(orderId);
}

// 声明参数 Schema
Param(z.string().regex(/^O\d{10}$/), {
  description: "Order ID (format: O followed by 10 digits, e.g. O1234567890)",
})(getOrder, undefined, 0);

// 注册 @Inject for repo 参数
const paramTypes: unknown[] = [];
paramTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", paramTypes, getOrder);
Inject()(getOrder, undefined, 1);

// 声明工具元数据
Tool({
  description: "Retrieve a single order by its ID",
  tags: ["orders"],
})(getOrder);
```

### 4.4 `McpApplication` — 应用容器

```ts
class McpApplication {
  constructor(name: string, options?: McpApplicationOptions)
  static fromConfig(path: string, options?: McpApplicationOptions): Promise<McpApplication>
}

interface McpApplicationOptions {
  disableValidation?: boolean;  // 禁用内置 ValidationMiddleware（默认 false）
  shutdownTimeoutMs?: number;   // 优雅关停超时时间（默认 30000ms）
  devTools?: DevToolsOptions | boolean;  // DevTools 调试端点
}
```

#### 注册方法

| 方法 | 说明 |
|------|------|
| `registerTool(fn)` | 注册一个 `@Tool` 装饰的函数 |
| `registerTools(ClassConstructor)` | 注册 `@McpTools` 装饰的类（扫描所有 `@McpTool` 方法） |
| `register(Class)` | 注册类到 IoC 容器（单例） |
| `registerValue(token, value)` | 直接注册值/实例 |
| `use(middleware)` | 添加自定义中间件 |
| `useTransport(adapter)` | 添加传输适配器 |
| `registerIntegration(module)` | 注册集成模块（Browser/MQ/Cache 等） |

#### 生命周期

| 方法 | 说明 |
|------|------|
| `onReady(handler)` | 服务器连接传输层后调用 |
| `onShutdown(handler)` | SIGTERM / SIGINT 时关停前调用 |
| `run()` | 启动 MCP 服务器（默认 Stdio 传输） |

#### 内省

| 方法 | 说明 |
|------|------|
| `getToolDescriptor(name)` | 获取已注册工具的描述符 |
| `getAllToolDescriptors()` | 获取所有已注册工具描述符 |

### 4.5 `ToolContext` — 工具上下文

```ts
interface ToolContext {
  tool: ToolDescriptor;          // 工具元数据和 input_schema
  args: Record<string, unknown>; // 解析后的参数（可变；ValidationMiddleware 会替换）
  traceId: string;               // 自动生成的 UUID，每请求唯一
  user?: UserPrincipal;          // 可选的调用者身份
  attributes: Map<string, unknown>; // 扩展属性（请求上下文等）
}

interface UserPrincipal {
  id: string;
  roles?: string[];
}
```

---

## 五、HTTP 传输：远程访问

Stdio 只支持本地进程间通信。要让 MCP Server 支持远程访问，需要用 **StreamableHttpTransportAdapter**。

参考示例 `examples/ts-http-server`：

```ts
import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { StreamableHttpTransportAdapter } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Tool definition ──────────────────────────────────────────────────────────

export async function greet(name: string): Promise<string> {
  return `Hello, ${name}! Welcome to mcp-kit HTTP server.`;
}
Param(z.string().min(1), { description: "Name to greet" })(greet, undefined, 0);
Tool({ description: "Greet someone by name" })(greet);

export async function getServerTime(): Promise<string> {
  return new Date().toISOString();
}
Tool({ description: "Get the current server time in ISO format" })(getServerTime);

// ─── Application setup ────────────────────────────────────────────────────────

const app = new McpApplication("http-server");

app.registerTool(greet);
app.registerTool(getServerTime);

// 🔑 关键：配置 HTTP 传输
const httpTransport = new StreamableHttpTransportAdapter({
  port: Number(process.env.MCP_SERVER_PORT) || 3000,
  host: "0.0.0.0",
  path: "/mcp",
  cors: {
    origins: ["*"],
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-API-Key"],
    exposedHeaders: ["Mcp-Session-Id"],
    credentials: true,
  },
  sessionIdGenerator: "stateless",
});

app.useTransport(httpTransport);

app.onReady(() => {
  process.stderr.write("[http-server] MCP server ready on http://0.0.0.0:3000/mcp\n");
  process.stderr.write("[http-server] Health check: http://0.0.0.0:3000/healthz\n");
});

await app.run();
```

启动后：
- MCP 端点：`http://localhost:3000/mcp`
- 健康检查：`http://localhost:3000/healthz`

### 传输方式对比

| 传输 | 场景 | 特点 |
|------|------|------|
| **Stdio** | 本地 LLM 客户端（Claude Desktop） | 进程间通信，无需端口 |
| **StreamableHttp** | 远程访问、微服务架构 | 支持多客户端、CORS、健康检查 |
| **SSE** | 需要服务器推送的场景 | 基于 HTTP 长连接 |

```ts
// Stdio 传输（默认）
app.useTransport(new StdioTransportAdapter());

// HTTP 传输
app.useTransport(new StreamableHttpTransportAdapter({ port: 3000, host: "0.0.0.0", path: "/mcp" }));

// SSE 传输
app.useTransport(new SseTransportAdapter({ port: 3000, host: "0.0.0.0", ssePath: "/sse", messagePath: "/message" }));
```

---

## 六、依赖注入 + 自定义中间件

参考示例 `examples/ts-order-service`，演示完整的 DI + 中间件架构。

### 6.1 项目结构

```
src/
├── index.ts                          # 应用入口
├── repositories/
│   └── order.repository.ts           # 数据层（注入到 Tool）
├── tools/
│   ├── get-order.tool.ts             # 函数风格工具
│   ├── list-orders.tool.ts           # 函数风格工具
│   └── order.tools.ts               # 类风格工具（二选一）
└── middleware/
    └── audit.middleware.ts           # 审计中间件
```

### 6.2 数据层：Repository

```ts
// src/repositories/order.repository.ts
export type OrderStatus = "PAID" | "PENDING" | "CANCELLED";

export interface Order {
  id: string;
  customerId: string;
  status: OrderStatus;
  amount: number;
  createdAt: string;
}

export class OrderRepository {
  private readonly orders = new Map<string, Order>([
    ["O1234567890", { id: "O1234567890", customerId: "C001", status: "PAID", amount: 99.99, createdAt: "2024-01-15T10:00:00Z" }],
    ["O9876543210", { id: "O9876543210", customerId: "C002", status: "PENDING", amount: 149.5, createdAt: "2024-01-16T14:30:00Z" }],
    ["O5555555555", { id: "O5555555555", customerId: "C001", status: "CANCELLED", amount: 29.99, createdAt: "2024-01-17T09:15:00Z" }],
  ]);

  findById(id: string): Order | null {
    return this.orders.get(id) ?? null;
  }

  findAll(status?: OrderStatus): Order[] {
    const all = Array.from(this.orders.values());
    if (status) {
      return all.filter((o) => o.status === status);
    }
    return all;
  }

  save(order: Order): void {
    this.orders.set(order.id, order);
  }
}
```

### 6.3 工具定义（函数风格 + `@Inject`）

```ts
// src/tools/get-order.tool.ts
import "reflect-metadata";
import { z } from "zod";
import { Tool, Param, Inject } from "@mcp-kit/core";
import { OrderRepository, type Order } from "../repositories/order.repository.js";

export async function getOrder(
  orderId: string,
  repo: OrderRepository
): Promise<Order | null> {
  return repo.findById(orderId);
}

// Apply decorators manually (bundler-compatible)
Param(z.string().regex(/^O\d{10}$/, "Order ID must be O followed by 10 digits"), {
  description: "Order ID (format: O followed by 10 digits, e.g. O1234567890)",
})(getOrder, undefined, 0);

// Register @Inject for repo parameter
const paramTypes: unknown[] = [];
paramTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", paramTypes, getOrder);
Inject()(getOrder, undefined, 1);

Tool({
  description: "Retrieve a single order by its ID",
  tags: ["orders"],
})(getOrder);
```

```ts
// src/tools/list-orders.tool.ts
import "reflect-metadata";
import { z } from "zod";
import { Tool, Param, Inject } from "@mcp-kit/core";
import { OrderRepository, type Order, type OrderStatus } from "../repositories/order.repository.js";

export async function listOrders(
  status: OrderStatus | undefined,
  repo: OrderRepository
): Promise<Order[]> {
  return repo.findAll(status);
}

Param(
  z.enum(["PAID", "PENDING", "CANCELLED"]).optional(),
  { description: "Filter by order status (optional)" }
)(listOrders, undefined, 0);

const paramTypes: unknown[] = [];
paramTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", paramTypes, listOrders);
Inject()(listOrders, undefined, 1);

Tool({
  description: "List orders, optionally filtered by status",
  tags: ["orders"],
})(listOrders);
```

> 💡 **关键区别**：`@Param` 参数出现在 LLM 看到的 `input_schema` 中，`@Inject` 参数不会。这让 LLM 只需要传业务参数，Repository 等基础设施由框架自动注入。

### 6.4 自定义中间件

```ts
// src/middleware/audit.middleware.ts
import type { Middleware, ToolContext } from "@mcp-kit/core";

export class AuditMiddleware implements Middleware {
  readonly order = 200;
  readonly name = "AuditMiddleware";

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const startTime = Date.now();

    try {
      const result = await next();
      const elapsed = Date.now() - startTime;

      process.stderr.write(
        `[AUDIT] traceId=${ctx.traceId} tool=${ctx.tool.name} status=ok elapsed=${elapsed}ms\n`
      );

      return result;
    } catch (err) {
      const elapsed = Date.now() - startTime;
      process.stderr.write(
        `[AUDIT] traceId=${ctx.traceId} tool=${ctx.tool.name} status=error elapsed=${elapsed}ms error=${(err as Error).message}\n`
      );
      throw err;
    }
  }
}
```

### 6.5 组装应用

```ts
// src/index.ts
import "reflect-metadata";
import { McpApplication } from "@mcp-kit/core";
import { OrderRepository } from "./repositories/order.repository.js";
import { getOrder } from "./tools/get-order.tool.js";
import { listOrders } from "./tools/list-orders.tool.js";
import { AuditMiddleware } from "./middleware/audit.middleware.js";

const app = new McpApplication("order-service");

// 1. 注册 IoC 组件
app.register(OrderRepository);

// 2. 注册工具
app.registerTool(getOrder);
app.registerTool(listOrders);

// 3. 注册中间件
app.use(new AuditMiddleware());

// 4. 生命周期钩子
app.onReady(() => {
  process.stderr.write("[order-service] MCP server ready\n");
  process.stderr.write("[order-service] Tools: get_order, list_orders\n");
});

app.onShutdown(() => {
  process.stderr.write("[order-service] Shutting down...\n");
});

// 5. 启动
await app.run();
```

### 6.6 中间件执行顺序（洋葱模型）

中间件按 `order` 升序排列，`order` 越小越外层（先执行请求侧，后执行响应侧）：

```
请求 →  ObservabilityMiddleware (order=5)
      → AuthMiddleware         (order=10)
      → AuditMiddleware        (order=15)
      → RateLimitMiddleware    (order=20)
      → SandboxMiddleware      (order=25)
      → User Custom Middleware (order=50, 默认)
      → ValidationMiddleware   (order=100)
      → 🛠 Tool Function       ← 中心

响应 ←  ValidationMiddleware
      ← User Custom Middleware
      ← SandboxMiddleware
      ← RateLimitMiddleware
      ← AuditMiddleware
      ← AuthMiddleware
      ← ObservabilityMiddleware
```

| order | 中间件 | 职责 |
|-------|--------|------|
| 5 | ObservabilityMiddleware | 链路追踪、指标采集 |
| 10 | AuthMiddleware | 鉴权（API Key / JWT / RBAC） |
| 15 | AuditMiddleware | 审计日志（哈希链） |
| 20 | RateLimitMiddleware | 限流（令牌桶/漏桶/滑动窗口） |
| 25 | SandboxMiddleware | 安全沙箱（超时/并发/幂等） |
| 50 | 自定义中间件 | 默认 order 值 |
| 100 | ValidationMiddleware | 参数校验（Zod，自动启用） |

> 💡 如果中间件未指定 `order`，框架会默认赋值 `50`。

---

## 七、类装饰器风格（@McpTools）

除了函数风格，你还可以用类装饰器把相关工具组织到一个类中。

```ts
// src/tools/order.tools.ts
import "reflect-metadata";
import { z } from "zod";
import { McpTools, McpTool, McpParam, McpInject } from "@mcp-kit/core";
import { OrderRepository, type Order, type OrderStatus } from "../repositories/order.repository.js";

export class OrderTools {
  async getOrder(orderId: string, repo: OrderRepository): Promise<Order | null> {
    return repo.findById(orderId);
  }

  async listOrders(status: OrderStatus | undefined, repo: OrderRepository): Promise<Order[]> {
    return repo.findAll(status);
  }
}

// ─── Apply decorators manually (bundler-compatible) ───────────────────────────

// @McpTools()
McpTools()(OrderTools);

// getOrder: @McpParam + @McpInject + @McpTool
McpParam(
  z.string().regex(/^O\d{10}$/, "Order ID must be O followed by 10 digits"),
  { description: "Order ID (format: O followed by 10 digits, e.g. O1234567890)" }
)(OrderTools.prototype.getOrder, undefined, 0);

const getOrderParamTypes: unknown[] = [];
getOrderParamTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", getOrderParamTypes, OrderTools.prototype.getOrder);
McpInject()(OrderTools.prototype.getOrder, undefined, 1);

McpTool({
  description: "Retrieve a single order by its ID",
  tags: ["orders"],
})(OrderTools.prototype.getOrder);

// listOrders: @McpParam + @McpInject + @McpTool
McpParam(
  z.enum(["PAID", "PENDING", "CANCELLED"]).optional(),
  { description: "Filter by order status (optional)" }
)(OrderTools.prototype.listOrders, undefined, 0);

const listOrdersParamTypes: unknown[] = [];
listOrdersParamTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", listOrdersParamTypes, OrderTools.prototype.listOrders);
McpInject()(OrderTools.prototype.listOrders, undefined, 1);

McpTool({
  description: "List orders, optionally filtered by status",
  tags: ["orders"],
})(OrderTools.prototype.listOrders);
```

注册时用 `registerTools` 一次性注册类中所有工具：

```ts
const app = new McpApplication("order-service");
app.register(OrderRepository);
app.registerTools(OrderTools);  // 扫描所有 @McpTool 方法
await app.run();
```

### 类装饰器 vs 函数装饰器对照

| 类装饰器 | 函数装饰器 | 说明 |
|-----------|-----------|------|
| `@McpTools()` | — | 标记类为工具容器 |
| `@McpTool(options)` | `@Tool(options)` | 标记方法/函数为 MCP 工具 |
| `@McpParam(schema, opts?)` | `@Param(schema, opts?)` | 标记参数为工具输入 |
| `@McpInject()` | `@Inject()` | 标记参数为 IoC 注入 |

---

## 八、YAML 配置驱动

除了在代码里手动注册，你还可以用 `mcp.yaml` 声明式配置，实现零代码注册。

参考示例 `examples/ts-order-service/mcp.yaml`：

```yaml
# mcp.yaml — Full configuration example for ts-order-service
#
# Usage: McpApplication.fromConfig("mcp.yaml")

app:
  name: order-service
  version: "1.0.0"

server:
  transports:
    - stdio

# Tool registration via class decorator (@McpTools)
# Format: "./path/to/compiled.js#ExportName"
tools:
  - class: "./dist/tools/order.tools.js#OrderTools"
  # Alternatively, register individual function tools:
  # - function: "./dist/tools/get-order.tool.js#getOrder"
  # - function: "./dist/tools/list-orders.tool.js#listOrders"

# Middleware registration (instantiated with no-arg constructor)
middleware:
  - class: "./dist/middleware/audit.middleware.js#AuditMiddleware"

# IoC container component registration
container:
  - class: "./dist/repositories/order.repository.js#OrderRepository"
```

然后在入口文件中一行加载：

```ts
import { McpApplication } from "@mcp-kit/core";

const app = await McpApplication.fromConfig("mcp.yaml");
await app.run();
```

### 模块路径格式

所有 `class` 和 `function` 字段使用格式 `"./path/to/compiled.js#ExportName"`：
- 路径相对于 `mcp.yaml` 文件所在目录
- 必须指向**编译后的 JS 文件**（不是 `.ts` 源文件）
- `#ExportName` 是模块的命名导出

### 支持环境变量占位符

YAML 配置支持 `${VAR}` 和 `${VAR:default}` 格式的环境变量占位符：

```yaml
server:
  transports:
    - type: streamable_http
      port: ${MCP_SERVER_PORT:3000}
      host: ${MCP_SERVER_HOST:0.0.0.0}

auth:
  strategies:
    - type: api-key
      header: "X-API-Key"
      keys:
        - ${MCP_API_KEY}
```

### 配置加载错误码

| Code | 常量 | 说明 |
|------|------|------|
| `MCPKIT-CFG-001` | `CONFIG_FILE_NOT_FOUND` | 配置文件路径不存在 |
| `MCPKIT-CFG-002` | `MODULE_PATH_INVALID` | 模块路径无法加载 |
| `MCPKIT-CFG-003` | `EXPORT_NOT_FOUND` | 模块中未找到命名导出 |
| `MCPKIT-CFG-004` | `MIDDLEWARE_INIT_FAILED` | 中间件构造函数抛出异常 |

---

## 九、集成模块实战

### 9.1 IoT 事件处理（Cache + MQ）

参考示例 `examples/ts-iot-events`，演示 Cache 和消息队列集成：

```ts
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
```

> 💡 生产环境替换：`InMemoryCacheClient` → Redis，`InMemoryMessageQueue` → Kafka/RabbitMQ。

### 9.2 网页爬虫（Browser Integration）

参考示例 `examples/ts-web-crawler`：

```ts
import "reflect-metadata";
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import { BrowserIntegration } from "@mcp-kit/core";
import { z } from "zod";

// ─── In-memory page store (replace with DB in production) ─────────────────────

interface CrawledPage {
  url: string;
  title: string;
  content: string;
  crawledAt: string;
}

const pageStore = new Map<string, CrawledPage>();

// ─── Browser Integration ──────────────────────────────────────────────────────

const browser = new BrowserIntegration({
  poolSize: 2,
  userAgent: "Mozilla/5.0 (compatible; mcp-kit-crawler/1.0)",
  delayRange: [500, 1000],
});

// ─── Tools ────────────────────────────────────────────────────────────────────

@Tool({ description: "Crawl a web page and store its content for later search" })
async function crawl_page(
  @Param(z.string().url(), { description: "URL to crawl" }) url: string,
  @Param(z.string().optional(), { description: "CSS selector to extract specific content (optional)" })
  selector?: string
): Promise<{ url: string; title: string; contentLength: number; crawledAt: string }> {
  const pool = browser.getPool();
  const page = await pool.acquire();

  try {
    await page.navigate(url, { waitUntil: "domcontentloaded" });
    const title = await page.evaluate<string>("document.title");

    let content: string;
    if (selector) {
      content = await page.evaluate<string>(
        `document.querySelector('${selector}')?.innerText ?? ''`
      );
    } else {
      content = await page.evaluate<string>(
        "document.body?.innerText?.slice(0, 10000) ?? ''"
      );
    }

    const crawledAt = new Date().toISOString();
    pageStore.set(url, { url, title, content, crawledAt });

    return { url, title, contentLength: content.length, crawledAt };
  } finally {
    await pool.release(page);
  }
}

@Tool({ description: "Search crawled pages by keyword" })
async function search_pages(
  @Param(z.string().min(1), { description: "Keyword to search for" }) keyword: string,
  @Param(z.number().int().min(1).max(20).default(5), { description: "Max results to return" })
  limit: number = 5
): Promise<Array<{ url: string; title: string; snippet: string; crawledAt: string }>> {
  // ... keyword search logic
}

// ─── Application ──────────────────────────────────────────────────────────────

const app = new McpApplication("ts-web-crawler");
app.registerIntegration(browser);
app.registerTool(crawl_page);
app.registerTool(search_pages);

await app.run();
```

> 💡 注意 `app.registerIntegration(browser)` 注册集成模块，框架会自动管理其生命周期（onInit/onShutdown）。

### 9.3 知识库助手（Vector + LLM + FileSystem）

参考示例 `examples/ts-kb-assistant`：

```ts
import "reflect-metadata";
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import {
  VectorIntegration,
  LLMIntegration,
  FileSystemIntegration,
  InMemoryVectorStore,
  MockLLMClient,
} from "@mcp-kit/core";
import { z } from "zod";

// ─── Integrations ─────────────────────────────────────────────────────────────

const vectorStore = new InMemoryVectorStore();   // 生产环境换 Qdrant/pgvector
const llmClient = new MockLLMClient();            // 生产环境换 OpenAILLMClient

const fsIntegration = new FileSystemIntegration({
  allowedRoots: [process.env.KB_ROOT ?? process.cwd()],
});

// ─── Tools ────────────────────────────────────────────────────────────────────

@Tool({ description: "Ingest a document into the knowledge base" })
async function ingest_document(
  @Param(z.string(), { description: "Absolute path to the document file" }) filePath: string,
  @Param(z.string().default("default"), { description: "Collection name to store in" })
  collection: string = "default"
): Promise<{ id: string; title: string; chunks: number }> {
  // Read file
  const result = await fsIntegration.read(filePath);

  // Split into chunks (simple 500-char chunks)
  const chunkSize = 500;
  const chunks: string[] = [];
  for (let i = 0; i < result.content.length; i += chunkSize) {
    chunks.push(result.content.slice(i, i + chunkSize));
  }

  // Generate mock embeddings (in production, use EmbeddingClient)
  const docId = `doc_${Date.now()}`;
  const vectors = chunks.map((chunk, i) => ({
    id: `${docId}_chunk_${i}`,
    vector: [Math.random(), Math.random(), Math.random()],
    metadata: { filePath, chunk, chunkIndex: i, docId },
  }));

  await vectorStore.upsert(collection, vectors);

  return { id: docId, title: filePath.split("/").pop() ?? filePath, chunks: chunks.length };
}

@Tool({ description: "Search the knowledge base and get an AI-generated answer" })
async function search_knowledge(
  @Param(z.string().min(1), { description: "Question or search query" }) query: string,
  @Param(z.string().default("default"), { description: "Collection to search in" })
  collection: string = "default",
  @Param(z.number().int().min(1).max(10).default(3), { description: "Number of chunks to retrieve" })
  topK: number = 3
): Promise<{ answer: string; sources: Array<{ filePath: string; snippet: string }> }> {
  // Generate mock query embedding
  const queryVector = [Math.random(), Math.random(), Math.random()];

  // Vector search
  const results = await vectorStore.search(collection, queryVector, topK);

  if (results.length === 0) {
    return { answer: "No relevant documents found in the knowledge base.", sources: [] };
  }

  // Build context from retrieved chunks
  const context = results
    .map((r, i) => `[${i + 1}] ${String(r.metadata?.chunk ?? "")}`)
    .join("\n\n");

  // LLM summarization
  llmClient.setChatResponse(
    `Based on the retrieved documents, here is the answer to "${query}":\n\n${context.slice(0, 500)}...`
  );

  const answer = await llmClient.chat([
    { role: "system", content: "You are a helpful knowledge base assistant. Answer based on the provided context." },
    { role: "user", content: `Context:\n${context}\n\nQuestion: ${query}` },
  ]);

  const sources = results.map((r) => ({
    filePath: String(r.metadata?.filePath ?? ""),
    snippet: String(r.metadata?.chunk ?? "").slice(0, 200),
  }));

  return { answer: String(answer), sources };
}

// ─── Application ──────────────────────────────────────────────────────────────

const app = new McpApplication("ts-kb-assistant");
app.registerIntegration(fsIntegration);
app.registerTool(ingest_document);
app.registerTool(search_knowledge);

await app.run();
```

---

## 十、测试：零传输直接调用

`McpTestContext` 让你无需启动 MCP 传输层，直接调用工具——包括完整的中间件管道和依赖注入。

### 10.1 基础测试

参考示例 `examples/ts-hello-world/tests/echo.test.ts`：

```ts
import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { McpApplication, McpTestContext, ErrorCodes } from "@mcp-kit/core";
import { z } from "zod";
import { Tool, Param } from "@mcp-kit/core";

// ─── Fixture: echo tool (same as src/index.ts but isolated for testing) ───────

export async function echoForTest(msg: string): Promise<string> {
  return `echo: ${msg}`;
}
Param(z.string().min(1), { description: "Message to echo" })(echoForTest, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echoForTest);

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("echo tool", () => {
  it("returns echoed message", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("echo_for_test", { msg: "hello" });
    expect(result).toBe("echo: hello");
  });

  it("returns echoed message with special characters", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    const result = await ctx.callTool("echo_for_test", { msg: "Hello, World! 🌍" });
    expect(result).toBe("echo: Hello, World! 🌍");
  });

  it("rejects empty message (min(1) validation)", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("echo_for_test", { msg: "" })
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("rejects missing message", async () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const ctx = McpTestContext.withApp(app);
    await expect(
      ctx.callTool("echo_for_test", {})
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_FAILED });
  });

  it("tool descriptor has correct structure", () => {
    const app = new McpApplication("hello-world-test");
    app.registerTool(echoForTest);

    const descriptor = app.getToolDescriptor("echo_for_test");
    expect(descriptor.name).toBe("echo_for_test");
    expect(descriptor.description).toBe("Echo a message back to the caller");
    expect(descriptor.input_schema.properties).toHaveProperty("msg");
    expect(descriptor.input_schema.required).toContain("msg");
  });
});
```

### 10.2 高级测试：Mock 依赖 + 用户身份

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { McpTestContext, resetGlobalContainer } from "@mcp-kit/core";

describe("getOrder", () => {
  let ctx: McpTestContext;

  beforeEach(() => {
    resetGlobalContainer();  // 避免测试间状态泄漏
    ctx = McpTestContext.withApp(app);

    // 替换真实 Repository 为 Mock
    ctx.mock(OrderRepository, {
      findById: async (id: string) => ({ id, status: "PAID" }),
      findAll: () => [],
      save: () => {},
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

### 10.3 McpTestContext API

```ts
class McpTestContext {
  static withApp(app: McpApplication): McpTestContext
  mock<T>(token: Token, instance: T): this          // 覆盖依赖
  asUser(principal: UserPrincipal): this             // 设置调用者身份
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>
  middlewareTrace: string[]                          // 最近一次 callTool() 经过的中间件名称
}
```

---

## 十一、内置中间件速查

| 中间件 | order | 用途 | 关键类 |
|--------|-------|------|--------|
| **Observability** | 5 | 指标采集 + 链路追踪 + OTLP 导出 | `ObservabilityMiddleware` |
| **Auth** | 10 | API Key / JWT / RBAC / ABAC 鉴权 | `AuthMiddleware` |
| **Audit** | 15 | 哈希链审计 + 多 Sink + 脱敏 | `AuditMiddleware` |
| **RateLimit** | 20 | 令牌桶/漏桶/滑动窗口限流 | `RateLimitMiddleware` |
| **Sandbox** | 25 | 超时/并发控制/幂等/读写分离 | `SandboxMiddleware` |
| **Validation** | 100 | Zod 参数校验（自动启用） | `ValidationMiddleware` |

### 使用示例

```ts
import {
  AuthMiddleware, ApiKeyStrategy,
  RateLimitMiddleware,
  AuditMiddleware, ConsoleSink,
  ObservabilityMiddleware,
  SandboxMiddleware,
} from "@mcp-kit/core";

// 鉴权
app.use(new AuthMiddleware({
  strategies: [new ApiKeyStrategy({ header: "X-API-Key", keys: ["sk-xxx"] })],
}));

// 限流
app.use(new RateLimitMiddleware({
  rules: [{ algorithm: "token-bucket", capacity: 100, refillRate: 10, scope: "global" }],
}));

// 审计
app.use(new AuditMiddleware({
  sinks: [new ConsoleSink()],
  masking: { fields: ["password", "token"], strategy: "partial" },
}));

// 可观测性
app.use(new ObservabilityMiddleware({
  exporters: [new OTLPTraceExporter({ endpoint: "http://localhost:4317" })],
}));

// 安全沙箱
app.use(new SandboxMiddleware({
  defaultTimeout: "30s",
  maxConcurrency: 5,
}));
```

### 工具级装饰器

你还可以在单个工具上叠加中间件行为：

```ts
import { RequireAuth, RateLimit, Timeout, Idempotent, AuditLog } from "@mcp-kit/core";

@Tool({ description: "Sensitive operation" })
@RequireAuth({ roles: ["admin"] })
@RateLimit({ perMinute: 10, scope: "user" })
@Timeout("30s")
@Idempotent()
@AuditLog({ level: "INFO", sensitiveFields: ["password"] })
async function sensitiveOperation(/* ... */) { /* ... */ }
```

---

## 十二、CLI 工具

### 安装

```bash
npm install -g @mcp-kit/core
# 或使用 npx
npx mcp-kit --help
```

### `mcp-kit init`

交互式脚手架，一键生成项目：

```bash
mkdir my-service && cd my-service
mcp-kit init
```

生成文件：
- `package.json`（含 `@mcp-kit/core` 依赖）
- `tsconfig.json`（含 `experimentalDecorators: true`）
- `mcp.yaml`（含 `app.name` 和工具注册）
- `src/index.ts`（启动代码）
- `src/tools/hello.tools.ts`（示例 `@McpTools` 类）

### `mcp-kit dev [entry]`

开发模式，文件变更自动重启：

```bash
mcp-kit dev                # 监听 src/**/*.ts，变更自动重启
mcp-kit dev src/server.ts  # 自定义入口
```

需要安装 `tsx`：

```bash
npm install -D tsx
```

---

## 十三、开发与调试技巧

### 13.1 DevTools 调试端点

```ts
const app = new McpApplication("my-service", {
  devTools: { enabled: true, port: 6789 }
});
```

启动后可访问 DevTools 端点查看指标和调用追踪。

### 13.2 日志输出

⚠️ **Stdio 模式下**，不要用 `console.log()`，它会干扰 MCP 协议！必须用 `process.stderr.write()`：

```ts
// ✅ 正确
process.stderr.write("[my-service] Something happened\n");

// ❌ 错误（会破坏 MCP 协议）
console.log("Something happened");
```

### 13.3 IoC 容器管理

```ts
import { getGlobalContainer, resetGlobalContainer } from "@mcp-kit/core";

// 获取全局容器
const container = getGlobalContainer();

// 测试中重置容器，避免状态泄漏
resetGlobalContainer();
```

### 13.4 优雅关停

McpApplication 自动注册 `SIGTERM` / `SIGINT` 信号处理：
1. 触发 `onShutdown` 钩子
2. 关闭传输适配器（逆序）
3. 关闭集成模块（逆序）
4. 等待进行中的请求完成（超时由 `shutdownTimeoutMs` 控制，默认 30 秒）
5. 关闭 MCP Server

---

## 十四、错误码速查

所有框架错误继承 `MCPKitError`：

```ts
class MCPKitError extends Error {
  code: ErrorCode;      // 结构化错误码（如 "MCPKIT-VAL-001"）
  details?: unknown;    // 附加上下文（如 Zod issues 数组）
  cause?: Error;        // 原始错误
}
```

| Code | 常量 | 说明 |
|------|------|------|
| `MCPKIT-CORE-001` | `TOOL_NAME_CONFLICT` | 重复的工具名注册 |
| `MCPKIT-CORE-002` | `TOOL_DESCRIPTION_MISSING` | `@Tool` 缺少 `description` |
| `MCPKIT-CORE-003` | `DEPENDENCY_NOT_REGISTERED` | IoC 令牌未找到 |
| `MCPKIT-CORE-004` | `TOOL_NOT_FOUND` | 工具名未注册 |
| `MCPKIT-CORE-005` | `TOOLS_CLASS_NOT_MARKED` | 类未用 `@McpTools()` 装饰 |
| `MCPKIT-CFG-001` | `CONFIG_FILE_NOT_FOUND` | `mcp.yaml` 未找到 |
| `MCPKIT-CFG-002` | `MODULE_PATH_INVALID` | 模块路径无法加载 |
| `MCPKIT-CFG-003` | `EXPORT_NOT_FOUND` | 命名导出未找到 |
| `MCPKIT-CFG-004` | `MIDDLEWARE_INIT_FAILED` | 中间件实例化失败 |
| `MCPKIT-VAL-001` | `VALIDATION_FAILED` | Zod 校验失败 |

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

## 十五、学习路径

```
Level 1  🟢 Hello World       → @Tool + @Param + run()
Level 2  🔵 HTTP 传输          → StreamableHttpTransportAdapter
Level 3  🟡 依赖注入           → @Inject + IoC Container
Level 4  🟠 中间件             → 自定义 Middleware + 洋葱模型
Level 5  🟣 YAML 配置          → mcp.yaml + fromConfig()
Level 6  🔴 集成模块           → DB + Cache + MQ + Browser + Vector + LLM
生产就绪  ⚫ 全套中间件         → Auth + RateLimit + Audit + Sandbox + Observability
```

| 阶段 | 你会学到 | 对应示例 |
|------|---------|---------|
| Level 1 | 工具定义 + 启动服务器 | `examples/ts-hello-world` |
| Level 2 | HTTP 远程访问 + CORS + 健康检查 | `examples/ts-http-server` |
| Level 3 | `@Inject` 依赖注入 + Repository 模式 | `examples/ts-order-service` |
| Level 4 | 自定义中间件 + 洋葱模型 + 审计日志 | `examples/ts-order-service` |
| Level 5 | YAML 配置驱动 + 环境变量占位符 | `examples/ts-order-service/mcp.yaml` |
| Level 6 | Cache/MQ/Browser/Vector/LLM 集成 | `examples/ts-iot-events` / `examples/ts-web-crawler` / `examples/ts-kb-assistant` |
| 生产就绪 | 鉴权 + 限流 + 沙箱 + 可观测 | 内置中间件 |

---

## 十六、常见问题

### Q1: 为什么装饰器要手动调用 `Param(...)(fn, undefined, 0)` 而不是用 `@Param(...)` 语法？

手动调用方式与所有打包工具（esbuild、tsup、swc 等）兼容。标准 TypeScript 装饰器语法 `@Param(...)` 在某些打包工具下不兼容。如果你使用 `tsc` 编译且开启了 `experimentalDecorators`，两种写法等价。

另外，在 IoT / Web Crawler / KB Assistant 等示例中，你也会看到 `@Tool(...)` / `@Param(...)` 装饰器语法糖的直接使用——这需要 `tsc` 编译支持。

### Q2: `@Inject` 参数为什么不出现在 `input_schema` 中？

这是 mcp-kit 的核心设计：`@Param` 参数是 LLM 需要提供的业务参数，`@Inject` 参数是框架自动注入的基础设施依赖。LLM 不需要知道你的数据库连接是什么。

### Q3: 如何选择 Stdio vs HTTP 传输？

- **Stdio**：本地 LLM 客户端（Claude Desktop），进程间通信，无需端口
- **StreamableHttp**：远程访问、微服务架构，支持多客户端、CORS、健康检查
- **SSE**：需要服务器推送的场景，基于 HTTP 长连接

### Q4: `McpTestContext` 和真实调用有什么区别？

`McpTestContext` 跳过了传输层（Stdio/HTTP），直接调用工具函数 + 中间件管道。功能完全一致（包括校验、中间件、依赖注入），只是不走网络。

### Q5: 为什么 Stdio 模式下不能用 `console.log()`？

Stdio 传输使用 `stdin` / `stdout` 与 LLM 客户端通信。`console.log()` 写入 `stdout` 会破坏 MCP 协议消息帧。必须使用 `process.stderr.write()` 输出调试信息。

### Q6: 如何在生产环境中替换内存实现？

| 内存实现 | 生产替代 |
|---------|---------|
| `InMemoryCacheClient` | Redis（通过 `CacheIntegration`） |
| `InMemoryMessageQueue` | Kafka（`KafkaDriver`）或 RabbitMQ（`RabbitMQDriver`） |
| `InMemoryVectorStore` | Qdrant（`QdrantStore`）或 pgvector（`PgVectorStore`） |
| `MockLLMClient` | OpenAI（`OpenAILLMClient`） |
| `MockDatabaseClient` | PostgreSQL（`PostgreSQLClient`）或 MySQL（`MySQLClient`） |
| `InMemoryRateLimiterStore` | Redis（`RedisRateLimiterStore`） |
