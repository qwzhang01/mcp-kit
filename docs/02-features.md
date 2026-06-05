# mcp-kit 功能设计文档

> 版本：v0.1 (Draft)  
> 日期：2026-04-21  
> 前置阅读：[`01-architecture.md`](./01-architecture.md)

本文档按"**能力模块 → 功能清单 → 接口契约 → 使用示例**"四段式描述每一块能力。
所有示例以 Python / TypeScript 双版本给出，Java / Go / Rust 的对齐形式见 `specs/`。

---

## 目录

- [模块 1：Core（应用容器）](#模块-1core应用容器)
- [模块 2：Declarative API（声明式 API）](#模块-2declarative-api声明式-api)
- [模块 3：Configuration（配置系统）](#模块-3configuration配置系统)
- [模块 4：Transport（传输层）](#模块-4transport传输层)
- [模块 5：Authentication & Authorization](#模块-5authentication--authorization)
- [模块 6：Rate Limiting & Quota](#模块-6rate-limiting--quota)
- [模块 7：Validation & Schema](#模块-7validation--schema)
- [模块 8：Audit & Compliance](#模块-8audit--compliance)
- [模块 9：Observability](#模块-9observability)
- [模块 10：Sandbox & Safety](#模块-10sandbox--safety)
- [模块 11：Integrations — HTTP](#模块-11integrations--http)
- [模块 12：Integrations — Database](#模块-12integrations--database)
- [模块 13：Integrations — Cache](#模块-13integrations--cache)
- [模块 14：Integrations — Message Queue](#模块-14integrations--message-queue)
- [模块 15：Integrations — Browser](#模块-15integrations--browser)
- [模块 16：Integrations — FileSystem](#模块-16integrations--filesystem)
- [模块 17：Integrations — LLM](#模块-17integrations--llm)
- [模块 18：Integrations — Vector DB](#模块-18integrations--vector-db)
- [模块 19：Scheduler & Events](#模块-19scheduler--events)
- [模块 20：Plugin System](#模块-20plugin-system)
- [模块 21：CLI & DevTools](#模块-21cli--devtools)
- [模块 22：Testing Toolkit](#模块-22testing-toolkit)
- [示例集（Examples）](#示例集examples)

---

## 模块 1：Core（应用容器）

### 1.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| C1 | `McpApplication` | 应用主入口，封装启动/停止/注册/查询 |
| C2 | IoC 容器 | 基于类型 + 限定符的依赖注入 |
| C3 | Bean 生命周期 | `onInit` / `onReady` / `onShutdown` 钩子 |
| C4 | 组件扫描 | 按目录或包名自动发现 `@Component` / `@tool` |
| C5 | EventBus | 进程内事件发布订阅 |
| C6 | 作用域（Scope） | `singleton` / `request` / `session` |
| C7 | 启动探针 | `/healthz` `/readyz` `/livez`（HTTP 模式） |

### 1.2 接口契约

```
interface McpApplication {
  register(component: Class | Instance): void
  registerTool(descriptor: ToolDescriptor, handler: Handler): void
  get<T>(type: Class<T>, qualifier?: string): T
  on(event: LifecycleEvent, handler: () => void): Disposable
  run(options?: RunOptions): Promise<void>
  shutdown(): Promise<void>
}
```

### 1.3 示例（Python）

```python
from mcp_kit import McpApplication, component, on_ready

@component
class OrderRepository:
    async def find(self, oid: str): ...

app = McpApplication.from_config("mcp.yaml")

@app.on_ready
async def warm_up(repo: OrderRepository):
    print("app is ready")

app.run()
```

### 1.4 示例（TypeScript）

```typescript
import { McpApplication, Component, OnReady } from "@mcp-kit/core";

@Component()
class OrderRepository { async find(id: string) { /*...*/ } }

const app = McpApplication.fromConfig("mcp.yaml");

@OnReady()
async function warmUp(repo: OrderRepository) {
  console.log("app is ready");
}

await app.run();
```

---

## 模块 2：Declarative API（声明式 API）

这是开发者日常接触最多的层。

### 2.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| D1 | `@tool` | 声明一个 MCP Tool |
| D2 | `@resource` | 声明一个 MCP Resource |
| D3 | `@prompt` | 声明一个 Prompt 模板 |
| D4 | `@param` / `Field` | 参数描述 & 校验规则 |
| D5 | `@inject` | 依赖注入 |
| D6 | `@component` | 声明可注入组件 |
| D7 | `@interceptor` | 声明业务切面 |
| D8 | Schema 自动推导 | 从类型签名生成 JSON Schema |
| D9 | 返回值自动序列化 | dataclass / pydantic / zod / record → JSON |
| D10 | 多实例分组 | 支持同一个类内多个 `@tool` |

### 2.2 统一 API 语义

| 操作 | Python | TypeScript | Java | Go | Rust |
| --- | --- | --- | --- | --- | --- |
| 声明工具 | `@app.tool()` | `@Tool()` | `@McpTool` | `mcp.Tool(...)` | `#[tool]` |
| 参数描述 | `x: int = Field(...)` | `@Param()` | `@Param` | struct tag | `#[param]` |
| 注入资源 | `db: MySQL = Inject()` | `@Inject() db: MySQL` | `@Autowired` | wire / fx | `#[inject]` |

### 2.3 示例（完整订单服务）

Python：
```python
from mcp_kit import McpApplication, Field, Inject
from mcp_kit.integrations.db import MySQL
from pydantic import BaseModel

class Order(BaseModel):
    id: str
    status: str
    amount: float

app = McpApplication.from_config("mcp.yaml")

@app.tool(description="查询订单详情", tags=["order"])
async def get_order(
    order_id: str = Field(..., description="订单号", pattern=r"^O\d{10}$"),
    db: MySQL = Inject(),
) -> Order:
    row = await db.query_one("SELECT * FROM orders WHERE id=:id", id=order_id)
    return Order(**row)

@app.resource(uri="orders://today", description="今日订单列表")
async def today_orders(db: MySQL = Inject()) -> list[Order]:
    return [Order(**r) for r in await db.query("... WHERE DATE(created_at)=CURDATE()")]

@app.prompt(name="order_summary", description="生成订单汇总")
def order_summary_prompt(orders: list[Order]) -> str:
    return f"请根据以下 {len(orders)} 条订单生成日报..."

app.run()
```

---

## 模块 3：Configuration（配置系统）

### 3.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| CFG1 | 多来源合并 | CLI > ENV > Remote > File > Default |
| CFG2 | Profile | `dev` / `test` / `prod` 切换 |
| CFG3 | 变量插值 | `${VAR}` / `${VAR:default}` |
| CFG4 | Schema 校验 | Pydantic / zod / jsonschema |
| CFG5 | 热更新 | 监听文件或远端变化 |
| CFG6 | 远端接入 | Nacos / Apollo / etcd / Consul（插件） |
| CFG7 | 加密字段 | `${enc:...}` 支持 Vault / KMS |
| CFG8 | 类型安全注入 | `@ConfigProperty("server.port")` |

### 3.2 示例

Python：
```python
from mcp_kit import ConfigProperty

@component
class MailerConfig:
    host: str = ConfigProperty("mailer.host")
    port: int = ConfigProperty("mailer.port", default=25)
```

### 3.3 配置 Schema 自动导出

```
$ mcp-kit config schema > config.schema.json
```

供 IDE（VSCode YAML 插件）自动补全与校验。

---

## 模块 4：Transport（传输层）

### 4.1 功能清单

| # | 传输 | 场景 |
| --- | --- | --- |
| T1 | Stdio | 本地 Agent、IDE 插件 |
| T2 | Streamable HTTP | 集中式部署 |
| T3 | SSE | 兼容早期 MCP 客户端 |
| T4 | WebSocket | 双向高频通信 |
| T5 | Unix Domain Socket | 同机 Sidecar，零信任 |
| T6 | gRPC（规划） | 内网高性能 |

### 4.2 统一能力

- **多传输并存**：同一进程同时暴露 Stdio + HTTP（开发/生产共用代码）
- **优雅关闭**：接到 SIGTERM 后拒绝新请求、等待在途请求完成（有超时兜底）
- **连接限流**：最大连接数、最大并发请求
- **中间件链**：HTTP 传输内置鉴权/限流/CORS/GZip

### 4.3 示例配置

```yaml
server:
  transports:
    - type: stdio
    - type: streamable_http
      port: 8080
      path: /mcp
      cors:
        origins: ["https://console.example.com"]
    - type: websocket
      port: 8081
```

---

## 模块 5：Authentication & Authorization

### 5.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| A1 | 多策略鉴权 | API Key / JWT / OAuth2 / mTLS / Session / 自定义 |
| A2 | 策略组合 | "API Key 或 JWT 任一通过" |
| A3 | 租户识别 | 从 token/header 提取 `tenantId` |
| A4 | RBAC | 角色-权限映射，支持通配符 |
| A5 | Scope | OAuth2 风格细粒度控制 |
| A6 | ABAC | 策略脚本（CEL / Rego） |
| A7 | 行级授权 | 工具返回结果按调用方过滤 |
| A8 | 调用签名 | HMAC 防篡改 |
| A9 | 工具白名单 | 默认白名单模式，必须显式暴露 |
| A10 | 脱敏输出 | 根据角色返回不同字段 |

### 5.2 策略接口

```
interface AuthStrategy {
  name: string
  authenticate(req: IncomingRequest): Promise<Principal | null>
}

interface AuthorizationPolicy {
  evaluate(ctx: Context, required: Requirement): Decision
}
```

### 5.3 示例（Python）

```python
from mcp_kit.auth import require_auth, Principal

@app.tool()
@require_auth(
    scopes=["order:read"],
    roles=["analyst", "admin"],
    policy="user.dept == resource.dept",          # ABAC
    row_filter=lambda ctx, args: {"owner": ctx.user.id},
)
async def get_order(order_id: str, db: MySQL = Inject()) -> dict:
    return await db.query_one("...")
```

### 5.4 示例（TS OAuth2 接入）

```yaml
auth:
  strategies:
    - type: oauth2
      issuer: https://auth.example.com/realms/mcp
      audience: mcp-order-service
      jwks_cache_ttl: 600s
      required_claims: [sub, email]
```

### 5.5 自定义策略

```python
from mcp_kit.auth import AuthStrategy, Principal, register

@register
class CompanySSOStrategy(AuthStrategy):
    name = "company-sso"
    async def authenticate(self, req) -> Principal | None:
        token = req.headers.get("X-Company-Token")
        user = await verify_with_sso(token)
        return Principal(id=user.id, roles=user.roles, tenant=user.tenant) if user else None
```

---

## 模块 6：Rate Limiting & Quota

### 6.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| R1 | 令牌桶 / 漏桶 / 滑动窗口 | 可选算法 |
| R2 | 本地 / 分布式（Redis） | 部署形态可切 |
| R3 | 多维度 | 全局 / 按用户 / 按租户 / 按工具 / 按 IP |
| R4 | 配额（长周期） | 日/月配额与瞬时限流区分 |
| R5 | 熔断 | 上游故障时快速失败 |
| R6 | 自适应降级 | 根据延迟/错误率动态下调 |

### 6.2 示例

```python
@app.tool()
@rate_limit(per_minute=60, scope="user")          # 每用户 60/min
@rate_limit(per_minute=1000, scope="global")      # 全局 1000/min
@quota(per_day=10000, scope="tenant")             # 租户日配额
async def search(q: str) -> list[str]: ...
```

---

## 模块 7：Validation & Schema

### 7.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| V1 | 输入 Schema 自动生成 | 由类型 + Field/Param 注解推导 |
| V2 | 输出 Schema 可选 | 用于文档与客户端提示 |
| V3 | 自定义校验器 | `@validator` |
| V4 | 错误统一格式 | `MCPKIT-VAL-xxx` |
| V5 | 国际化错误消息 | i18n 资源包 |
| V6 | 内置约束 | 长度、正则、范围、枚举、UUID、URL、邮箱… |
| V7 | 条件必填 | 跨字段依赖 |

Python 基于 Pydantic v2；TypeScript 基于 zod；Java 基于 Jakarta Validation；Go 基于 `validator` 标签；Rust 基于 `validator` crate。**但产出的 JSON Schema 跨语言一致。**

---

## 模块 8：Audit & Compliance

### 8.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| AU1 | 调用审计 | who / when / what / args / result / latency |
| AU2 | 敏感字段脱敏 | 按路径/正则脱敏 |
| AU3 | 结构化输出 | JSON / Protobuf |
| AU4 | Sink 可插拔 | stdout / file / Loki / Kafka / ClickHouse |
| AU5 | 采样 | 高频工具按比例采样 |
| AU6 | 合规模式 | GDPR（被遗忘权） / 等保（完整留存） |
| AU7 | 不可否认性 | 日志哈希链（Merkle） |

### 8.2 示例

```python
@app.tool()
@audit_log(
    level="INFO",
    sensitive_fields=["phone", "id_card"],
    include_result=False,
)
async def register_user(phone: str, id_card: str): ...
```

---

## 模块 9：Observability

### 9.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| O1 | OTel Traces | 自动 span，含中间件/集成层 |
| O2 | OTel Metrics | 调用量、延迟、错误、资源 |
| O3 | Structured Logs | JSON + traceId 自动注入 |
| O4 | 健康检查 | `/healthz` `/readyz` `/livez` |
| O5 | 自省接口 | `mcp-kit/inspect` 返回工具列表、Schema、配置摘要 |
| O6 | 性能画像 | pprof / perf / tokio-console 接入 |
| O7 | 实时仪表盘 | Grafana 官方 Dashboard |

### 9.2 默认指标清单

```
mcp_tool_calls_total{tool,status}
mcp_tool_duration_seconds{tool,quantile}
mcp_tool_errors_total{tool,code}
mcp_ratelimit_throttled_total{tool,scope}
mcp_auth_failures_total{strategy,reason}
mcp_integration_latency_seconds{integration,op}
mcp_concurrent_calls{tool}
```

---

## 模块 10：Sandbox & Safety

### 10.1 功能清单

| # | 功能 | 说明 |
| --- | --- | --- |
| S1 | 调用超时 | 注解/配置指定 |
| S2 | 并发限制 | 工具级 & 全局 |
| S3 | 内存/CPU 限制 | 进程或 cgroup 级 |
| S4 | 只读模式 | 禁止写类工具注册 |
| S5 | 网络白名单 | 工具内部出站受限 |
| S6 | Shell 沙箱 | 禁用管道/重定向/危险命令 |
| S7 | 文件路径沙箱 | chroot 或路径前缀校验 |
| S8 | 输出体积限制 | 防止大对象 OOM |
| S9 | 输入大小限制 | 防注入与 DoS |
| S10 | 幂等键 | 防重复调用 |

### 10.2 示例

```python
@app.tool(timeout="10s", max_concurrency=5, idempotency_key="order_id")
async def charge(order_id: str): ...
```

---

## 模块 11：Integrations — HTTP

### 11.1 能力

- HTTP 客户端（连接池、重试、熔断、超时、代理）
- 自动埋点 OTel
- 声明式客户端（类似 OpenFeign / retrofit）
- OpenAPI 导入：一条命令把一个 OpenAPI 生成为若干 Tool

### 11.2 示例（声明式 HTTP Client）

Python：
```python
from mcp_kit.integrations.http import http_client

@http_client(base_url="https://api.weather.com", timeout="5s")
class WeatherApi:
    async def today(self, city: str) -> dict: ...       # GET /today?city={city}

@app.tool()
async def get_weather(city: str, api: WeatherApi = Inject()) -> dict:
    return await api.today(city)
```

### 11.3 OpenAPI 反向接入

```
$ mcp-kit import openapi ./petstore.yaml --prefix petstore_
```

自动生成每个 endpoint 的 Tool 包装，含鉴权映射、参数校验。

---

## 模块 12：Integrations — Database

### 12.1 支持的驱动

- 关系型：MySQL、PostgreSQL、SQLite、MSSQL、Oracle
- 文档：MongoDB
- 时序：InfluxDB、TDengine
- 图：Neo4j
- 兼容：ODBC / JDBC（Java 专属）

### 12.2 能力

- 连接池（per-datasource）
- 事务注解 `@transactional`
- 读写分离
- 多数据源
- 参数化查询（禁手拼 SQL）
- 查询超时
- 返回行数上限（默认 10k，防止 LLM 上下文炸）

### 12.3 示例

```python
@app.tool()
@transactional
async def transfer(
    from_id: str, to_id: str, amount: float,
    db: MySQL = Inject(),
):
    await db.execute("UPDATE accounts SET balance = balance - :a WHERE id = :i",
                     a=amount, i=from_id)
    await db.execute("UPDATE accounts SET balance = balance + :a WHERE id = :i",
                     a=amount, i=to_id)
```

---

## 模块 13：Integrations — Cache

### 13.1 能力

- 驱动：Redis / Memcached / 本地 Caffeine 风格
- 注解：`@cacheable` / `@cache_evict` / `@cache_put`
- 击穿保护：互斥 + 预刷新
- Key 策略：按参数自动生成 / 用户级 / 租户级

### 13.2 示例

```python
@app.tool()
@cacheable(key="user:{user_id}", ttl="10m", protect_breakdown=True)
async def get_user(user_id: str, db: MySQL = Inject()) -> dict: ...
```

---

## 模块 14：Integrations — Message Queue

### 14.1 能力

- 驱动：Kafka / RabbitMQ / NATS / Pulsar / Redis Stream
- Producer 注解：`@publish(topic=...)`
- Consumer 注解：`@subscribe(topic=...)`（非 Tool，但同容器管理）
- 事务消息、延迟消息、死信队列

### 14.2 示例

```python
@app.tool()
async def place_order(items: list[str], mq: Kafka = Inject()) -> dict:
    order = {"id": gen_id(), "items": items}
    await mq.publish("orders.created", order)
    return order

@app.subscribe(topic="orders.paid")
async def on_paid(evt: dict):
    ...
```

---

## 模块 15：Integrations — Browser

### 15.1 能力

- 基于 Playwright（Python / TS），Java/Go 用 CDP 或 Playwright-Java
- 浏览器池化（冷启动慢，复用实例）
- 内置工具：`browser.navigate` / `browser.screenshot` / `browser.extract` / `browser.click` / `browser.fill`
- 脚本录制回放
- 反爬规避策略（UA、代理、随机延迟）
- 超时与资源回收

### 15.2 示例

```python
from mcp_kit.integrations.browser import Browser

@app.tool(description="抓取页面正文")
async def fetch_article(url: str, browser: Browser = Inject()) -> str:
    page = await browser.new_page()
    try:
        await page.goto(url, wait_until="networkidle")
        return await page.inner_text("article")
    finally:
        await page.close()
```

---

## 模块 16：Integrations — FileSystem

### 16.1 能力

- 沙箱目录（必须预先声明允许的根路径）
- 常见操作 Tool：read / write / list / search / grep
- 文件大小限制
- MIME 检测
- 虚拟文件系统（对接 S3 / OSS / HDFS）

---

## 模块 17：Integrations — LLM

让 MCP Server 内部也能调 LLM（常见场景：摘要、分类、rerank）。

### 17.1 能力

- 多 Provider：OpenAI / Anthropic / 通义 / 混元 / Ollama / vLLM
- 统一 Chat/Embedding 接口
- Token 计量、费用统计（计入 Metrics）
- 结构化输出（JSON mode / tool calling）

### 17.2 示例

```python
@app.tool()
async def summarize(text: str, llm: LLM = Inject()) -> str:
    return await llm.chat([
        {"role": "system", "content": "请用三句话总结："},
        {"role": "user", "content": text},
    ])
```

---

## 模块 18：Integrations — Vector DB

- 驱动：Chroma / Milvus / Qdrant / PgVector / Weaviate
- 统一接口：`upsert / search / delete / collection 管理`
- 配套 Embedding 客户端（复用模块 17）

---

## 模块 19：Scheduler & Events

### 19.1 功能

| # | 功能 | 说明 |
| --- | --- | --- |
| SCH1 | `@scheduled(cron="...")` | 定时任务 |
| SCH2 | 分布式锁 | 多实例只执行一次（基于 Redis/DB） |
| SCH3 | 失败重试 | 指数退避 |
| SCH4 | 事件发布订阅 | 进程内 `EventBus` |
| SCH5 | 跨进程事件 | 通过 MQ 桥接 |

### 19.2 示例

```python
@app.scheduled(cron="0 */5 * * * *", lock="refresh_cache")
async def refresh_cache(cache: Redis = Inject()):
    ...
```

---

## 模块 20：Plugin System

### 20.1 能力

- 插件即 Python package / npm package / jar / go module / crate
- `mcp.yaml` 声明启用，容器自动发现
- 插件可提供：Integration、AuthStrategy、Exporter、Interceptor、Transport
- 版本兼容检查（declaring `peer_version: mcp-kit ^1.0`）
- 热加载（开发模式）

### 20.2 插件骨架

```python
from mcp_kit.plugin import plugin, McpPlugin

@plugin(name="company-oa", version="1.0.0")
class OaPlugin(McpPlugin):
    def register(self, app: McpApplication):
        app.register_tool(...)
        app.register_integration(...)
```

---

## 模块 21：CLI & DevTools

### 21.1 CLI 命令

```
mcp-kit new <template>        # 脚手架
mcp-kit dev                   # 开发模式（热重载）
mcp-kit run                   # 生产运行
mcp-kit inspect               # 列出工具/资源/Prompt/Schema
mcp-kit config schema         # 导出配置 JSON Schema
mcp-kit config validate       # 校验配置
mcp-kit import openapi <f>    # OpenAPI → Tools
mcp-kit import jdbc <url>     # 数据表 → Tools（CRUD 生成）
mcp-kit test                  # 运行单测 + TCK
mcp-kit bench                 # 性能基线
mcp-kit docs                  # 生成静态工具文档站
mcp-kit plugin add <pkg>      # 安装插件
```

### 21.2 本地调试 UI

`mcp-kit dev` 启动后附带 Web UI：
- 查看已注册 Tool / Resource / Prompt
- 手动构造入参触发调用
- 看请求链路（调用哪些中间件、耗时分布）
- 实时日志 & Metrics 面板
- Mock LLM 客户端发起 `list_tools` / `call_tool`

### 21.3 IDE 集成

- VSCode 插件：`mcp.yaml` 补全、Tool 定义跳转、Schema 预览
- JetBrains 插件：同上 + 运行配置模板

---

## 模块 22：Testing Toolkit

### 22.1 能力

- 测试用 `McpTestContext`：无 Transport，直接调 Tool
- Fixture：Mock 鉴权、Mock 集成、临时配置
- TCK：跨语言一致性测试用例（`specs/conformance/`）
- 快照测试：ToolDescriptor 快照比对
- Fuzz：对输入 Schema 随机生成用例

### 22.2 示例

```python
from mcp_kit.testing import McpTestContext

async def test_get_order():
    async with McpTestContext(app) as tc:
        tc.as_user(id="u1", roles=["admin"])
        tc.mock(MySQL).query_one.return_value = {"id": "O123", "status": "PAID"}
        
        result = await tc.call_tool("get_order", {"order_id": "O123"})
        
        assert result["status"] == "PAID"
        assert tc.audit_records[0].user_id == "u1"
```

---

## 示例集（Examples）

框架仓库下 `examples/` 目录提供以下开箱即用的项目，每个都附 `README` 与 `mcp.yaml`：

| 示例 | 说明 | 覆盖模块 |
| --- | --- | --- |
| `hello-world` | 最小 Tool | 1, 2 |
| `order-service` | 订单查询（带 RBAC + 审计） | 2, 5, 8, 12 |
| `weather-openapi` | OpenAPI 反向生成 | 11, 21 |
| `kb-assistant` | 向量检索 + LLM 摘要 | 17, 18 |
| `web-crawler` | 浏览器抓取 + 存库 | 12, 15 |
| `enterprise-gateway` | 多租户 + OAuth2 + 限流 + 审计 | 3, 4, 5, 6, 8, 9 |
| `serverless-faas` | 部署到 FaaS（冷启动优化） | 4, 10 |
| `iot-events` | MQ 事件驱动 + Tool 暴露 | 14, 19 |
| `polyglot-twins` | 同一业务 Python/TS 双实现 | 跨语言一致性 |
| `migration-from-raw-sdk` | 从官方裸 SDK 迁移指南 | 全部 |

每个示例遵循以下目录约定，降低学习成本：

```
examples/order-service/
├── README.md              # 业务背景、运行指南、截图
├── mcp.yaml               # 配置
├── src/
│   ├── tools/             # @tool 定义
│   ├── components/        # @component
│   └── interceptors/      # @interceptor
├── tests/
└── Dockerfile
```

---

## 附：Java / Go / Rust 预览（对齐预告）

以同一个 `get_order` 为例：

### Java（Spring Boot Starter 风格）

```java
@RestController
@McpServer(name = "order-service")
public class OrderTools {

    @Autowired JdbcTemplate db;

    @McpTool(description = "查询订单详情")
    @RequireAuth(scopes = "order:read")
    @RateLimit(perMinute = 60)
    public Order getOrder(@Param("订单号") @Pattern("O\\d{10}") String orderId) {
        return db.queryForObject("SELECT * FROM orders WHERE id=?", orderRowMapper, orderId);
    }
}
```

### Go（函数 + 构建器）

```go
app := mcpkit.New("order-service").FromConfig("mcp.yaml")

mcpkit.Tool(app, "get_order",
    mcpkit.Desc("查询订单详情"),
    mcpkit.RequireScopes("order:read"),
    mcpkit.RateLimit(mcpkit.PerMinute(60)),
    func(ctx mcpkit.Ctx, in struct{ OrderID string `json:"order_id" desc:"订单号"` }) (Order, error) {
        return orderRepo.Get(ctx, in.OrderID)
    },
)

app.Run()
```

### Rust（过程宏）

```rust
#[mcp_tool(description = "查询订单详情")]
#[require_auth(scopes = "order:read")]
#[rate_limit(per_minute = 60)]
async fn get_order(
    #[param("订单号")] order_id: String,
    db: Inject<MySql>,
) -> Result<Order> {
    db.query_one("SELECT * FROM orders WHERE id = $1", &[&order_id]).await
}
```

**关键点：** 语法各不相同，但 Schema / 中间件顺序 / 错误码 / OTel 语义 / 配置文件**完全一致**。

---

*本文档持续演进。任何模块的新能力须先更新本文档，再进入实现。*
