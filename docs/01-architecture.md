# mcp-kit 架构设计文档

> 版本：v0.1 (Draft)  
> 作者：avinzhang  
> 日期：2026-04-21  
> 状态：草案 / 待评审

---

## 0. 文档阅读指南

本文档是 `mcp-kit` 项目的**总纲**，定义"做什么、怎么分层、如何扩展、跨语言如何对齐"。
落地能力（有哪些模块、每个模块干什么）见《02-features.md》；实施节奏见《03-roadmap.md》。

---

## 1. 项目定位（Positioning）

### 1.1 一句话定义

> **mcp-kit 是面向企业级场景的 MCP（Model Context Protocol）应用开发框架，让开发者"只写业务"，鉴权、限流、审计、追踪、配置、资源管理全部由框架接管。**

### 1.2 类比坐标

| 领域 | 底层协议/运行时 | 轻量封装 | **企业级框架（我们的坐标）** |
| --- | --- | --- | --- |
| Java Web | Servlet | Jetty/Undertow | **Spring Boot** |
| Python Web | WSGI/ASGI | Flask | FastAPI + 企业脚手架 |
| Go Web | net/http | Gin/Echo | Kratos / go-zero |
| **MCP** | MCP 协议 | 官方 SDK / FastMCP | **mcp-kit** |

### 1.3 我们不做什么（边界）

- ❌ 不重复实现 MCP 协议：**直接复用官方 SDK**（`@modelcontextprotocol/sdk`、`mcp` python sdk），协议层变化跟官方走。
- ❌ 不做 MCP **客户端**（Agent/LLM 那一侧），只做 **Server 侧**。
- ❌ 不做 LLM 推理引擎，只做"把业务暴露给 LLM"的这一环。
- ❌ 不做闭源绑定，核心完全开源；企业版只加"合规/可视化"等增值能力。

### 1.4 核心价值主张

1. **开箱即用的企业能力栈**：鉴权、RBAC、限流、审计、链路追踪、配置中心、连接池——**都不用用户写**。
2. **约定优于配置**：目录即约定，注解即注册，无需手写 `list_tools` / `call_tool` 分发逻辑。
3. **多语言一致体验**：Python / TypeScript / Java / Go / Rust 通过同一份 **Spec** 对齐，开发者在不同语言间切换无缝。
4. **渐进式复杂度**：5 行代码起步，30 行接入企业能力，300 行搭建生产集群。
5. **原生可观测**：OpenTelemetry 为一等公民，Trace / Metrics / Log 三件套默认开启。

---

## 2. 设计原则（Design Principles）

这 7 条原则在后续所有决策中拥有**否决权**。

| # | 原则 | 内涵 | 反例（会被拒绝） |
| --- | --- | --- | --- |
| P1 | **Convention over Configuration** | 目录结构、命名、默认行为提供最优解 | 每个项目都要写一堆 `register_xxx()` |
| P2 | **Progressive Disclosure** | 简单事简单做，复杂事可做 | 为了 Hello World 也要先理解 DI 容器 |
| P3 | **Protocol-First, Spec-Driven** | 先写跨语言 Spec 再写实现 | TS 先跑通，Python 再"翻译"一遍 |
| P4 | **Composable over Monolithic** | 所有能力皆可插拔、可替换、可组合 | 鉴权跟核心强耦合，想换就要改源码 |
| P5 | **Observable by Default** | 指标/追踪/日志默认开启 | 用户要自己埋点才能看到调用情况 |
| P6 | **Secure by Default** | 默认配置就是安全的 | 默认允许任意调用、日志打印密码 |
| P7 | **Multi-Language Parity** | 跨语言概念对齐，而非 API 逐字对齐 | Python 装饰器逐字搬到 Java 变得怪异 |

---

## 3. 总体架构（Architecture Overview）

### 3.1 架构全景图

```
┌───────────────────────────────────────────────────────────────────────────┐
│                        User Business Code                                  │
│       @Tool / @Resource / @Prompt  +  领域对象/领域服务                     │
│       (这是 80% 开发者每天接触的全部内容)                                   │
├───────────────────────────────────────────────────────────────────────────┤
│                        Cross-Cutting Layer (AOP)                           │
│   Auth │ RBAC │ RateLimit │ Validation │ Cache │ Retry │ Circuit Breaker │
│   Audit │ Trace │ Metrics │ Log │ Timeout │ Sandbox │ Idempotency         │
├───────────────────────────────────────────────────────────────────────────┤
│                        Application Container (IoC)                         │
│   DI Container │ Lifecycle │ Config │ EventBus │ Scheduler │ Plugin Mgr   │
├───────────────────────────────────────────────────────────────────────────┤
│                        Integration Layer                                   │
│   HTTP │ DB (SQL/NoSQL) │ Cache │ MQ │ Browser │ FileSystem │ LLM │ ...   │
├───────────────────────────────────────────────────────────────────────────┤
│                        MCP Protocol Layer                                  │
│       (完全复用官方 SDK，我们只做 Adapter 与注册表)                         │
├───────────────────────────────────────────────────────────────────────────┤
│                        Transport Layer                                     │
│         Stdio │ SSE │ Streamable HTTP │ WebSocket │ Unix Socket            │
└───────────────────────────────────────────────────────────────────────────┘
```

### 3.2 分层职责说明

| 层 | 职责 | 对开发者可见度 | 可替换性 |
| --- | --- | --- | --- |
| Business | 承载业务逻辑，只声明 Tool / Resource / Prompt | **高** (100%) | — |
| Cross-Cutting | 通过注解/装饰器/拦截器切入业务调用链 | 中（通过注解使用） | 高（策略可替换） |
| Container | IoC 容器、生命周期、配置、事件、调度 | 低（默认透明） | 中（接口稳定） |
| Integration | 封装常见外部资源，提供统一 Client/Driver | 中（通过注入使用） | 高（可插拔） |
| Protocol | MCP 协议适配（list_tools、call_tool 等分发） | 无（完全透明） | 低（跟官方 SDK） |
| Transport | 真正的数据收发 | 通过配置选择 | 高（多实现） |

### 3.3 关键设计：请求调用链（Call Pipeline）

每一次 Tool 调用都会经过一条**可扩展的责任链**，类似 Spring MVC 的 HandlerInterceptor，但更像 ASP.NET Core 的 Middleware：

```
Client Request
   │
   ▼
┌──────────────────────────────────────────────────────────┐
│ 1. Transport Decode             (Stdio/SSE/HTTP 解析)     │
│ 2. Protocol Dispatch            (call_tool → Handler)    │
│ 3. Context Build                (TraceId/User/Tenant)    │
│ 4. Authentication Middleware    (API Key/JWT/OAuth2/mTLS)│
│ 5. Authorization Middleware     (RBAC / Scope / Policy)  │
│ 6. RateLimit Middleware         (Token Bucket / Redis)   │
│ 7. Validation Middleware        (Pydantic/Zod/Jakarta)   │
│ 8. Cache Middleware             (可选：读缓存命中即返回) │
│ 9. Audit Pre-Hook                                        │
│10. User Interceptors            (用户自定义切面)         │
│11. ───── Tool Business Logic ─────                       │
│12. Audit Post-Hook                                       │
│13. Response Serialize                                    │
│14. Metrics / Trace Finalize                              │
└──────────────────────────────────────────────────────────┘
   │
   ▼
Client Response
```

这条链的实现采用 **洋葱模型（Onion Model）**，每个中间件可以在 `before` / `after` / `onError` 三个时机插入逻辑，并且调用链顺序通过 `order` 属性控制。

### 3.4 关键设计：模块结构（Module Graph）

```
                          ┌──────────────┐
                          │  mcp-kit-bom │  (版本基线)
                          └──────┬───────┘
                                 │
                 ┌───────────────┼───────────────────────┐
                 ▼               ▼                       ▼
         ┌──────────────┐ ┌──────────────┐      ┌──────────────┐
         │   core       │ │   protocol   │      │  transport   │
         │ IoC/AOP/Cfg  │ │ MCP Adapter  │      │ Stdio/SSE/.. │
         └──────┬───────┘ └──────┬───────┘      └──────┬───────┘
                │                │                     │
                └───────┬────────┴─────────────────────┘
                        ▼
                 ┌──────────────┐
                 │    starter   │ ← 一站式依赖 (Spring Boot Starter 思想)
                 └──────┬───────┘
                        │
          ┌─────────────┼────────────────┬────────────┬──────────────┐
          ▼             ▼                ▼            ▼              ▼
     ┌────────┐    ┌──────────┐   ┌───────────┐ ┌────────┐    ┌──────────┐
     │  auth  │    │observ..  │   │integr-http│ │integr- │    │integr-   │
     │        │    │ OTel     │   │           │ │  db    │    │ browser  │
     └────────┘    └──────────┘   └───────────┘ └────────┘    └──────────┘
                         │
                         ▼
                  (Prometheus / Jaeger / Loki)
```

每个圈都是独立发布单元（npm package / pypi package / maven artifact / go module / crate），通过 `starter` 聚合默认组合。

---

## 4. 核心抽象（Core Abstractions）

这 10 个抽象是跨语言必须保持**语义一致**的"锚点"。

| 抽象 | 说明 | 对标 Spring |
| --- | --- | --- |
| `McpApplication` | 应用主入口，持有容器与生命周期 | `ApplicationContext` |
| `Tool` | 可被 LLM 调用的函数/方法 | `@RequestMapping` |
| `Resource` | 可被 LLM 读取的数据源 | `@RestController` 的 GET |
| `Prompt` | 可被 LLM 使用的 Prompt 模板 | — |
| `Component` | 可注入的业务组件 | `@Component` |
| `Interceptor` | 拦截 Tool 调用的切面 | `HandlerInterceptor` |
| `Middleware` | 响应式管道中的节点 | Filter / Middleware |
| `ResourceHandle` | 外部资源句柄（连接池托管） | `DataSource` |
| `ConfigSource` | 配置来源抽象 | `PropertySource` |
| `Context` | 每次调用的运行时上下文 | `RequestContext` |

### 4.1 关键抽象：`Context`

每次 Tool 调用，框架都会构造一个 `Context` 对象贯穿整条链路：

```
Context {
  traceId: String
  spanId: String
  tenantId: String?            // 多租户场景
  user: Principal?             // 调用方身份
  tool: ToolDescriptor         // 当前调用的工具元信息
  args: Map<String, Any>       // 入参（已校验）
  attributes: Map<String, Any> // 拦截器之间传递数据
  deadline: Instant?           // 超时时刻
  cancel(): void               // 主动取消
}
```

**跨语言一致**：Python 是 `ContextVar`，TS 是 `AsyncLocalStorage`，Java 是 `ThreadLocal`+`Reactor Context`，Go 是 `context.Context`，Rust 是 `tracing::Span` + 自定义扩展。

### 4.2 关键抽象：`ToolDescriptor`

所有语言都要能产出同样结构的 ToolDescriptor：

```yaml
name: query_order
description: 根据订单号查询订单
input_schema:           # JSON Schema
  type: object
  properties:
    order_id: { type: string, description: 订单号 }
  required: [order_id]
output_schema: ...      # JSON Schema
metadata:
  auth:
    scopes: [order:read]
  rate_limit:
    per_minute: 60
  audit:
    level: INFO
    sensitive_fields: []
  tags: [finance, order]
```

这个结构就是后面工具市场、文档生成、权限可视化的基础。

---

## 5. 扩展点设计（Extension Points）

框架的生命力取决于**开放给第三方的缝隙**是否合理。我们定义 8 个稳定扩展点：

| # | 扩展点 | 用途 | 示例 |
| --- | --- | --- | --- |
| E1 | `TransportProvider` | 新增传输方式 | 实现 gRPC 传输 |
| E2 | `AuthStrategy` | 新增鉴权方式 | 对接企业 SSO |
| E3 | `AuthorizationPolicy` | 自定义授权 | 属性级 ABAC |
| E4 | `RateLimitStrategy` | 限流算法 | 滑动窗口、分布式令牌桶 |
| E5 | `Interceptor` | 业务切面 | 脱敏、金丝雀流量 |
| E6 | `IntegrationModule` | 新外部资源 | 对接自研消息中间件 |
| E7 | `ConfigSource` | 配置来源 | 对接 Nacos / Apollo |
| E8 | `ObservabilityExporter` | 可观测性出口 | 自研 APM |

每个扩展点都：
- 有稳定接口（版本以 SemVer 管理）
- 有 SPI 机制（`@AutoRegister` / `entry_points` / `ServiceLoader`）
- 有官方 TCK（Technology Compatibility Kit）测试套件

---

## 6. 跨语言规范（Multi-Language Parity）

### 6.1 语言路线图

| 阶段 | 主语言 | 从语言 | 说明 |
| --- | --- | --- | --- |
| **Phase A** | Python | — | 快速验证概念，AI 圈主流 |
| **Phase B** | TypeScript | 跟 Python 对齐 | Node 生态 & 前端 Agent |
| **Phase C** | Java | 独立实现 + Spring Boot Starter | 传统企业市场 |
| **Phase D** | Go | 独立实现 + 云原生友好 | 基础设施/高性能场景 |
| **Phase E** | Rust | 独立实现 | 极致性能/边缘 |

### 6.2 对齐策略

> **"概念对齐，而非 API 对齐。"**

每个语言遵守以下 **5 项硬约束**：

1. **相同的 ToolDescriptor 产出**（YAML/JSON 结构一致）
2. **相同的配置文件格式**（`mcp.yaml` 通用）
3. **相同的可观测性语义**（OTel attributes 命名统一）
4. **相同的错误码体系**（`MCPKIT-XXX` 错误码表跨语言通用）
5. **相同的调用链语义**（中间件顺序、Context 字段、生命周期事件名）

以下可以"因地制宜"：

- 装饰器/注解的语法写法
- 依赖注入机制（Python `Inject()`、TS `reflect-metadata`、Java `@Autowired`、Go 手动 wire、Rust 过程宏）
- 异步模型（async/await、Future、Reactor、goroutine、tokio）

### 6.3 规范治理（Spec Governance）

`specs/` 目录是项目的"宪法"：

```
specs/
├── 0001-protocol.md              # 框架协议
├── 0002-tool-descriptor.md       # ToolDescriptor Schema
├── 0003-config-schema.yaml       # 配置 Schema
├── 0004-context.md               # Context 语义
├── 0005-middleware.md            # 中间件模型
├── 0006-error-codes.md           # 错误码表
├── 0007-observability.md         # OTel 语义
├── 0008-extension-points.md      # 扩展点接口
├── conformance/                  # 语言无关 TCK 用例
│   ├── auth/
│   ├── rate-limit/
│   └── lifecycle/
└── RFC-TEMPLATE.md
```

**任何跨语言语义变更必须先提 RFC**，RFC 合并后各语言再实现。TCK 自动跑在所有语言 CI 上，保证一致性。

---

## 7. 配置模型（Configuration Model）

### 7.1 配置来源优先级（高 → 低）

```
命令行参数  >  环境变量  >  远程配置中心  >  外部 mcp.yaml  >  内置 application.yaml  >  代码默认值
```

### 7.2 `mcp.yaml` 顶层结构

```yaml
app:
  name: order-service
  version: 1.0.0
  profile: prod                    # 多环境：dev/test/prod

server:
  transports:
    - type: stdio                  # 同时开多个传输
    - type: streamable_http
      port: 8080
      path: /mcp

auth:
  strategies:
    - type: api_key
      header: X-API-Key
      sources: [header, query]
    - type: jwt
      issuer: https://auth.example.com
      audience: mcp-order-service
  rbac:
    roles:
      admin:    [ "*" ]
      reader:   [ "query_*" ]

rate_limit:
  default: { per_minute: 600 }
  per_user: { per_minute: 60 }

observability:
  otel:
    endpoint: ${OTEL_ENDPOINT}
    sampler: parentbased_traceidratio
    ratio: 0.1

integrations:
  mysql:
    url: ${MYSQL_URL}
    pool: { size: 10, timeout: 3s }
  redis:
    url: ${REDIS_URL}

audit:
  enabled: true
  sink: { type: loki, endpoint: ${LOKI_ENDPOINT} }

plugins:
  - "@mcp-kit/integr-browser"
  - "my-company/mcp-plugin-oa"
```

### 7.3 配置热更新

- 支持 `watch` 模式（SIGHUP / FileWatcher / Nacos Listener）
- 分类：**热加载** vs **需重启**（文档明确标注）
- 热加载事件通过 `EventBus` 广播，组件自行决定是否响应

---

## 8. 错误与可观测性（Error & Observability）

### 8.1 错误模型

- 统一错误基类：`MCPKitError`
- 错误码形如 `MCPKIT-AUTH-001`，分类：`AUTH / AUTHZ / RATE / VALIDATION / INTEGRATION / INTERNAL / USER`
- 对外：包装成 MCP 协议标准错误（`JSONRPCError`）+ 附加 `data.code`
- 对内：保留原始堆栈 + Cause Chain

### 8.2 OTel 语义约定

```
mcp.tool.name          = "query_order"
mcp.tool.version       = "1.0.0"
mcp.tenant.id          = "tenant-123"
mcp.user.id            = "u-456"
mcp.auth.strategy      = "jwt"
mcp.ratelimit.key      = "user:u-456"
mcp.integration.target = "mysql"
mcp.error.code         = "MCPKIT-INTEGR-003"
```

### 8.3 默认三件套

- **Metrics**：`mcp_tool_calls_total`, `mcp_tool_duration_seconds`, `mcp_tool_errors_total`, `mcp_integration_latency_seconds`
- **Traces**：每次 Tool 调用一个根 Span，中间件与集成层均为子 Span
- **Logs**：结构化 JSON，自动带 traceId/spanId，敏感字段脱敏

---

## 9. 安全模型（Security Model）

### 9.1 四层防御

```
  ┌─ 传输层：TLS/mTLS/Unix Socket 权限
  ├─ 接入层：AuthN（谁）+ AuthZ（能做什么）
  ├─ 调用层：Validation / Sandbox / Timeout / 敏感词过滤
  └─ 数据层：SQL 参数化 / 输出脱敏 / 行级权限
```

### 9.2 默认安全姿态

- 默认**拒绝所有未鉴权请求**（Stdio 本地模式除外）
- 默认**不记录请求体**（避免日志泄密），可显式开启并配置脱敏
- 默认**超时 30s**、**内存限制**、**并发限制**
- 默认**工具白名单**为空（必须显式声明才暴露给 LLM）

---

## 10. 部署形态（Deployment Topologies）

框架同一份代码支持以下部署形态，通过配置切换：

| 形态 | 传输 | 适用场景 |
| --- | --- | --- |
| **Local Stdio** | Stdio | 桌面 Agent、IDE 插件 |
| **Sidecar** | Unix Socket / HTTP | 与业务进程同机 |
| **Gateway** | HTTP + SSE | 集中暴露多业务线 |
| **Cluster** | HTTP + 共享 Redis/DB | 多实例水平扩展 |
| **Serverless** | HTTP（冷启动优化） | FaaS 按需触发 |

---

## 11. 与官方 SDK 的关系（Relationship with Official SDK）

```
┌──────────────────────────────┐
│         mcp-kit              │
│  (企业能力 + DX + 多语言对齐) │
└──────────────┬───────────────┘
               │ 依赖
               ▼
┌──────────────────────────────┐
│  Official MCP SDK            │
│  (协议实现 / 消息编解码)      │
└──────────────────────────────┘
```

- 协议能力：**100% 跟随官方**（不分叉）
- 版本策略：官方 SDK 小版本自动跟进，大版本发 Migration Guide
- 若官方后续补齐某些企业能力，我们以**适配器**方式对接，避免二选一

---

## 12. 架构决策记录（Initial ADRs）

| # | 决策 | 选择 | 理由 |
| --- | --- | --- | --- |
| ADR-001 | 是否自实现 MCP 协议 | 否，复用官方 SDK | 降低维护成本，跟随生态 |
| ADR-002 | 框架抽象单位 | Middleware + Interceptor 双层 | 区分"系统能力"与"业务切面" |
| ADR-003 | 配置格式 | YAML 为主，代码覆盖为辅 | 可读、跨语言支持好 |
| ADR-004 | 可观测性 | OpenTelemetry 为一等公民 | 事实标准，生态最广 |
| ADR-005 | 多语言策略 | Spec 驱动，而非 API 翻译 | 尊重语言习惯 |
| ADR-006 | 首发语言 | Python | AI 圈主流，快速验证 |
| ADR-007 | 模块发布单元 | 小而多 + starter 聚合 | 按需引入，避免臃肿 |

后续所有重大架构决策都走 ADR 流程（`docs/adr/NNNN-title.md`）。

---

## 13. 开发者第一印象（Developer Experience Showcase）

> 架构文档的最后，必须回答一个问题：**"对普通开发者来说，长什么样？"**

### 13.1 Hello Tool（10 秒上手）

Python：
```python
from mcp_kit import McpApplication, tool

app = McpApplication("hello-service")

@app.tool()
def echo(msg: str) -> str:
    """回显消息"""
    return f"echo: {msg}"

if __name__ == "__main__":
    app.run()
```

TypeScript：
```typescript
import { McpApplication, tool } from "@mcp-kit/core";

const app = new McpApplication("hello-service");

@tool()
function echo(msg: string): string {
  return `echo: ${msg}`;
}

app.run();
```

### 13.2 企业级 Tool（30 行覆盖 90% 生产需求）

```python
from mcp_kit import McpApplication, tool, Inject, Field
from mcp_kit.auth import require_auth
from mcp_kit.ratelimit import rate_limit
from mcp_kit.audit import audit_log
from mcp_kit.integrations.db import MySQL

app = McpApplication.from_config("mcp.yaml")

@app.tool(description="查询订单详情")
@require_auth(scopes=["order:read"])
@rate_limit(per_minute=60)
@audit_log(sensitive_fields=["phone"])
async def get_order(
    order_id: str = Field(..., description="订单号"),
    db: MySQL = Inject(),
) -> dict:
    return await db.query_one(
        "SELECT id, status, phone FROM orders WHERE id = :id",
        id=order_id,
    )

if __name__ == "__main__":
    app.run()
```

同一个例子的 TS / Java / Go / Rust 版本在《02-features.md》中给出，语义一致、语法地道。

---

## 14. 文档导航

- 📘 《功能设计文档》[`02-features.md`](./02-features.md)
- 📘 《开发计划》[`03-roadmap.md`](./03-roadmap.md)
- 📂 规范目录 `specs/`
- 📂 ADR 目录 `docs/adr/`
- 🧪 Demo 目录 `examples/`

---

*本文档采用 RFC 流程维护，任何架构性修改需提交 PR + ≥2 reviewer 同意。*
