# mcp-kit

> **Spring Boot for MCP** —— 面向企业级场景的 Model Context Protocol 应用开发框架。
>
> 让开发者**只写业务**，鉴权、限流、审计、追踪、配置、资源管理全部由框架接管。
> 一套设计、多语言实现：Python · TypeScript · Java · Go · Rust。

---

## 🚀 为什么需要 mcp-kit？

当企业要把自己的业务（订单、用户、知识库、内部工具…）暴露给 LLM 使用时，会重复遇到一堆"跟业务无关但必须做"的问题：

- 谁在调用？（AuthN）
- 能不能调用这个工具？（AuthZ / RBAC / Scope）
- 调用频率有没有限制？（Rate Limit / Quota）
- 出了问题怎么追？（Trace / Audit / Log）
- 参数怎么校验、敏感信息怎么脱敏？
- 数据库 / Redis / 浏览器 / MQ 怎么复用连接？

mcp-kit 把这些全部做成**声明式能力**，开发者一个注解/装饰器就拥有。

```python
@app.tool(description="查询订单详情")
@require_auth(scopes=["order:read"])
@rate_limit(per_minute=60)
@audit_log(sensitive_fields=["phone"])
async def get_order(order_id: str, db: MySQL = Inject()) -> Order:
    return await db.query_one("SELECT * FROM orders WHERE id=:id", id=order_id)
```

---

## 📚 文档导航

| 文档 | 阅读对象 | 内容 |
| --- | --- | --- |
| **[01 · 架构设计](./docs/01-architecture.md)** | 架构师 / Tech Lead | 定位、分层、核心抽象、扩展点、跨语言规范 |
| **[02 · 功能设计](./docs/02-features.md)** | 所有开发者 | 22 个模块的能力清单、接口契约、双语言示例 |
| **[03 · 开发计划](./docs/03-roadmap.md)** | PM / 参与者 | 版本路线图、里程碑、分工、风险登记 |

### 建议阅读顺序

1. 先读本 README（5 分钟）了解定位
2. 读《架构设计》第 1、3、13 节（15 分钟）理解是什么
3. 读《功能设计》目录 + 任意 2 个你关心的模块（15 分钟）
4. 读《开发计划》第 2、4、17 节（10 分钟）看如何落地

---

## 🎯 设计原则

| 原则 | 含义 |
| --- | --- |
| Convention over Configuration | 目录即约定，注解即注册 |
| Progressive Disclosure | 5 行代码起步，30 行覆盖生产 |
| Protocol-First, Spec-Driven | 先 Spec 再实现，跨语言靠 Spec 对齐 |
| Composable | 所有能力可插拔、可替换 |
| Observable by Default | OTel 三件套默认开启 |
| Secure by Default | 默认配置就是安全的 |
| Multi-Language Parity | 概念一致，语法地道 |

---

## 🏗 项目状态

- ✅ M0 文档：架构 / 功能 / 开发计划
- ✅ **TypeScript MVP**：核心库 `@mcp-kit/core` 已完成，覆盖率 ≥ 80%，含 2 个示例
- ⏳ M0 Spec：RFC-0001 ~ RFC-0006 起草中
- ⏳ Python MVP：待启动

详见《[开发计划](./docs/03-roadmap.md)》。

---

## ⚡ TypeScript 快速上手

```bash
# 安装依赖
npm install

# 构建核心库
npm run build -w typescript

# 运行 hello-world 示例测试
npm test --workspace=examples/ts-hello-world
```

```ts
import "reflect-metadata";
import { McpApplication, Tool, Param } from "@mcp-kit/core";
import { z } from "zod";

export async function echo(msg: string): Promise<string> {
  return `echo: ${msg}`;
}
Param(z.string().min(1), { description: "Message to echo" })(echo, undefined, 0);
Tool({ description: "Echo a message back to the caller" })(echo);

const app = new McpApplication("hello-world");
app.registerTool(echo);
await app.run();  // Stdio transport，直接接入 Claude Desktop
```

示例：
- **[ts-hello-world](./examples/ts-hello-world)** — 最简 5 行示例，快速上手
- **[ts-order-service](./examples/ts-order-service)** — 企业级示例，含 DI、自定义中间件、完整测试

---

## 🗺 预期仓库结构

```
mcp-kit/
├── specs/            # 跨语言规范（RFC + TCK）
├── docs/             # 总文档（你正在看）
├── python/           # Python 实现
├── typescript/       # TypeScript 实现
├── java/             # Java 实现（M8）
├── go/               # Go 实现（M9）
├── rust/             # Rust 实现（M10）
├── examples/         # 跨语言 Demo
└── tooling/          # 辅助脚本
```

---

## 🤝 参与方式

本项目目前处于 **立项期**，欢迎：

- 阅读文档、提 Issue 讨论定位与取舍
- 认领一个 RFC 的起草（见《开发计划》附录 18）
- 认领一个示例项目（见《功能设计》示例集）

---

## 📄 License

计划采用 **Apache License 2.0**（待立项时确认）。

---

*"The best framework is the one that disappears, leaving only your business logic."*
