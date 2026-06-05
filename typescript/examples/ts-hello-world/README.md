# ts-hello-world

最简 [mcp-kit](../../typescript) TypeScript 示例 —— 5 分钟上手 MCP Tool 开发。

## 演示内容

- `@Tool` 装饰器声明工具
- `@Param` + zod schema 做参数校验
- `McpApplication` 启动 Stdio 服务
- `McpTestContext` 编写单元测试

## 目录结构

```
ts-hello-world/
├── src/
│   └── index.ts        # 工具定义 + 应用启动
└── tests/
    └── echo.test.ts    # 单元测试（5 个用例）
```

## 快速开始

### 1. 安装依赖 & 构建核心库

```bash
# 在仓库根目录执行
npm install          # 或 pnpm install
npm run build -w typescript   # 先构建 @mcp-kit/core
```

### 2. 运行测试

```bash
npm test --workspace=examples/ts-hello-world
# 或
cd examples/ts-hello-world && npx vitest run
```

输出：

```
✓ tests/echo.test.ts (5 tests)
Tests  5 passed (5)
```

### 3. 启动服务（Stdio 模式）

```bash
cd examples/ts-hello-world
node --loader ts-node/esm src/index.ts
```

服务启动后会在 stderr 输出：

```
[hello-world] MCP server ready
```

## 核心代码

```ts
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import { z } from "zod";

// 定义工具函数
export async function echo(msg: string): Promise<string> {
  return `echo: ${msg}`;
}

// 手动应用装饰器（兼容所有 bundler）
Param(z.string().min(1), { description: "Message to echo" })(echo, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echo);

// 创建应用并注册工具
const app = new McpApplication("hello-world");
app.registerTool(echo);
await app.run();
```

## 配置 Claude Desktop

在 `~/Library/Application Support/Claude/claude_desktop_config.json` 中添加：

```json
{
  "mcpServers": {
    "hello-world": {
      "command": "node",
      "args": [
        "--loader", "ts-node/esm",
        "/path/to/mcp-kit/examples/ts-hello-world/src/index.ts"
      ]
    }
  }
}
```

重启 Claude Desktop 后，即可在对话中调用 `echo` 工具。

## 测试示例

```ts
import { McpApplication, McpTestContext, ErrorCodes } from "@mcp-kit/core";

const app = new McpApplication("test");
app.registerTool(echo);

const ctx = McpTestContext.withApp(app);

// 正常调用
const result = await ctx.callTool("echo", { msg: "hello" });
// => "echo: hello"

// 参数校验失败
await ctx.callTool("echo", { msg: "" });
// => throws { code: "MCPKIT-VAL-001" }
```

## 下一步

- 查看 [ts-order-service](../ts-order-service) 了解依赖注入、自定义中间件等企业级用法
- 查看 [核心库文档](../../typescript) 了解完整 API
