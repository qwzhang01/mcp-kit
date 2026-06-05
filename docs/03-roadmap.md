# mcp-kit 开发计划文档

> 版本：v0.1 (Draft)  
> 日期：2026-04-21  
> 前置阅读：[`01-architecture.md`](./01-architecture.md) & [`02-features.md`](./02-features.md)

---

## 0. 方法论

我们采用以下组合工作法：

| 方法 | 作用 |
| --- | --- |
| **Spec-Driven Development** | 先写 RFC/Spec，再写实现，跨语言靠 Spec 对齐 |
| **Release Train**（Google / Angular 风格） | 固定 6 周一个 Minor 版本，避免版本拖期 |
| **Trunk-Based + Feature Flag** | 主干开发，风险能力通过 Flag 渐进释放 |
| **Conformance Test Kit（TCK）** | 跨语言一致性用自动化测试兜底 |
| **Dogfooding** | 我们自己先用 mcp-kit 把 mcp-kit 的 DevTools 做出来 |

---

## 1. 版本策略（Versioning）

- **SemVer 2.0**（`MAJOR.MINOR.PATCH`）
- 所有子包共享同一 **BOM**（Bill of Materials），保证组合兼容性
- 通道：
  - `alpha`：不稳定，内部验证
  - `beta`：API 冻结，邀请用户试用
  - `rc`：发布候选，只修 Bug
  - `GA`：长期支持

### 1.1 发布节奏

```
每 2 周：patch（Bug 修复 + 文档）
每 6 周：minor（新特性）
每 12 月：major（破坏性变更，附 Migration Guide）
```

---

## 2. 里程碑总览

| 里程碑 | 版本 | 时长 | 核心目标 |
| --- | --- | --- | --- |
| **M0** 立项与规范 | 0.0.x | 3 周 | RFC 完成、仓库与 CI 就绪 |
| **M1** Python MVP | 0.1.0 | 6 周 | 能跑通"鉴权 + DB + HTTP"三件套 |
| **M2** 可观测与企业能力 | 0.2.0 | 6 周 | OTel、审计、限流、配置中心 |
| **M3** TypeScript 对齐 | 0.3.0 | 6 周 | TS 主干与 Python 功能对齐 |
| **M4** 场景扩充 | 0.4.0 | 6 周 | Browser、MQ、Cache、Vector、LLM |
| **M5** DevTools & Docs | 0.5.0 | 4 周 | CLI、本地 UI、文档站、脚手架 |
| **M6** Beta / Dogfood | 0.9.0 | 4 周 | 真实用户试用、修复反馈 |
| **M7** 1.0 GA（Python + TS） | **1.0.0** | 4 周 | LTS，API 冻结 |
| **M8** Java Starter | 1.1.0 | 8 周 | Spring Boot Starter GA |
| **M9** Go 版本 | 1.2.0 | 8 周 | Go 版本 GA |
| **M10** Rust 版本 | 1.3.0 | 8 周 | Rust 版本 GA |
| **M11** 生态 & 企业版 | 持续 | — | 插件市场、企业版、托管服务 |

**预计 Python + TS 1.0 发布时间：约 8–9 个月**（按一人 ≈1.0 FTE 或 2 人 0.5 FTE 估算）。

---

## 3. M0 — 立项与规范（3 周）

### 3.1 目标

- 项目"宪法"文件齐备，任何人来接手都能读懂意图
- 仓库、CI、Lint、文档站、Issue/PR 模板到位

### 3.2 交付物（Deliverables）

- [ ] `README.md`（含 30 秒电梯演讲）
- [ ] `docs/01-architecture.md`（✅ 本次已完成）
- [ ] `docs/02-features.md`（✅ 本次已完成）
- [ ] `docs/03-roadmap.md`（✅ 本次已完成）
- [ ] `specs/0001-protocol.md` 起草
- [ ] `specs/0002-tool-descriptor.md`（JSON Schema + 示例）
- [ ] `specs/0003-config-schema.yaml`
- [ ] `specs/0004-context.md`
- [ ] `specs/0005-middleware.md`（含洋葱模型 + order 规则）
- [ ] `specs/0006-error-codes.md`
- [ ] `specs/RFC-TEMPLATE.md`
- [ ] `CONTRIBUTING.md` / `CODE_OF_CONDUCT.md` / `SECURITY.md`
- [ ] Monorepo 搭建：`python/` + `typescript/` + `specs/` + `docs/` + `examples/`
- [ ] CI：Lint + Test + TCK 占位 + License 检查
- [ ] 文档站：Docusaurus 或 Nextra 空站点
- [ ] 仓库基础：Issue 模板、PR 模板、Release Please

### 3.3 退出标准（Exit Criteria）

- 3 位外部评审通过架构文档
- CI 流水线绿色
- 可通过一条命令跑起来空壳应用

---

## 4. M1 — Python MVP（6 周）

### 4.1 目标

**一个真实业务方能在 30 分钟内用 mcp-kit-python 跑起一个带鉴权和数据库的生产可用 MCP Server。**

### 4.2 周粒度计划

| 周 | 主题 | 主要任务 |
| --- | --- | --- |
| W1 | Core 容器 | IoC、生命周期、配置加载、`McpApplication` |
| W2 | 声明式 API | `@tool` `@resource` `@prompt`、Schema 自动推导、Pydantic 集成 |
| W3 | Transport | Stdio、Streamable HTTP（基于官方 SDK 包装） |
| W4 | AuthN/AuthZ | API Key、JWT、RBAC、Scope、自定义策略 |
| W5 | Integration-HTTP + Integration-DB | httpx Client、MySQL/PostgreSQL 连接池、事务 |
| W6 | 打磨 + Demo + 发版 | `examples/order-service` 上线，0.1.0 alpha 发布 |

### 4.3 交付物

- `mcp_kit` 主包（alpha 可用）
- `mcp_kit.auth`, `mcp_kit.integrations.http`, `mcp_kit.integrations.db`
- `examples/hello-world`, `examples/order-service`
- 单测覆盖率 ≥ 70%
- 上 PyPI（pre-release channel）

### 4.4 退出标准

- `examples/order-service` 在 MCP Inspector 中可调通
- `pip install mcp-kit` 在 macOS / Linux / Windows 均可用
- 文档 5 分钟上手指南完成

---

## 5. M2 — 可观测性与企业能力（6 周）

### 5.1 目标

**加上 M2 后，mcp-kit 成为"拿得出手给企业部署"的框架。**

### 5.2 重点任务

- 集成 OpenTelemetry：Trace + Metrics + Logs
- 审计子系统（可插 Sink）
- 限流（本地 + Redis 分布式）
- 熔断 / 重试 / 超时 / 幂等键
- 配置：Profile、远端配置（Nacos / Apollo 任选其一优先）
- Sandbox 基础能力（超时、并发限制、输入/输出大小）
- Grafana 仪表盘模板（官方）
- `examples/enterprise-gateway` 上线

### 5.3 退出标准

- OTel 三件套可导出到 Prometheus + Jaeger + Loki
- 压测：单机 > 2k QPS（Echo Tool），P99 < 20ms
- 审计日志可被 ClickHouse 消费

---

## 6. M3 — TypeScript 对齐（6 周）

### 6.1 目标

**TS 版主干功能与 Python 版对齐，共享同一份 Spec 与 TCK。**

### 6.2 周计划

| 周 | 主题 |
| --- | --- |
| W1 | Core + DI（`reflect-metadata` / stage-3 decorators） |
| W2 | 声明式 API + zod 集成 + Schema 推导 |
| W3 | Transport（Stdio / Streamable HTTP） |
| W4 | Auth + RateLimit + Observability |
| W5 | Integration-HTTP + Integration-DB（drizzle/prisma 任一） |
| W6 | 打磨 + `examples/` TS 版 + 0.3.0 发布 |

### 6.3 退出标准

- TCK 全量用例在 Python 与 TS 双端通过
- 相同 Demo 在两种语言下产生相同的 ToolDescriptor（字节级对比）
- npm 发布 `@mcp-kit/core` 等若干 package（pre-release）

---

## 7. M4 — 场景扩充（6 周）

把《功能设计》中剩余集成补齐：

- **Browser**（Python + TS 都基于 Playwright）
- **Message Queue**（Kafka + RabbitMQ 至少各一）
- **Cache**（Redis）
- **Vector DB**（PgVector + Milvus）
- **LLM**（OpenAI 兼容接口 + 本地 vLLM）
- **FileSystem**（带沙箱）

同步产出 `examples/web-crawler`、`examples/kb-assistant`、`examples/iot-events`。

---

## 8. M5 — DevTools & Docs（4 周）

### 8.1 任务

- CLI：`mcp-kit` 所有子命令
- 本地调试 Web UI（用 Vue 3 / TDesign 或 React / Radix UI，二选一）
- 文档站：完整教程 + API Reference + Cookbook
- VSCode 插件（MVP）
- 脚手架模板：4 套（basic / enterprise / serverless / polyglot）

### 8.2 退出标准

- 新人 **10 分钟内**从零跑通 enterprise 模板
- 文档站 Lighthouse 分 ≥ 90
- CLI 所有命令有 `--help` 且有 E2E 测试

---

## 9. M6 — Beta & Dogfooding（4 周）

### 9.1 做法

1. 邀请 5~10 个真实团队试用
2. 我们自己用 mcp-kit 重写一个真实内部工具（例如一个 Jira/TAPD 查询 MCP Server）
3. 每周收集反馈 → 开 Issue → 决策 → 修

### 9.2 退出标准

- 0 个 P0 Bug
- 至少 3 个外部团队明确表示"能替代他们当前方案"
- API 冻结（冻结后变更走 deprecation 流程）

---

## 10. M7 — 1.0 GA（4 周）

- 冻结 API（任何破坏性变更延后到 2.x）
- 完成 Migration Guide（从官方 SDK / FastMCP 迁移过来）
- LTS 政策：1.x 至少支持 18 个月
- 官方发布会（Blog + 视频 Demo）
- 提交 `awesome-mcp` 收录

---

## 11. M8 / M9 / M10 — Java / Go / Rust

每种语言共用同一模式：

```
第 1-2 周：核心容器 + Spec 对齐
第 3-4 周：Transport + 协议层（基于官方 SDK 或自行实现）
第 5 周：Auth + 可观测性
第 6 周：Integration（HTTP + DB）
第 7 周：Dev 模板 + Docs
第 8 周：TCK 全绿 + Beta → GA
```

### 语言特别考虑

| 语言 | 独特挑战 | 应对 |
| --- | --- | --- |
| Java | 注解处理 + Spring 生态融合 | 提供 `mcp-kit-spring-boot-starter`；编译期 APT 生成元数据 |
| Go | 缺乏注解，需构建器或 generate | `//go:generate` + struct tag；函数式 API |
| Rust | 宏 + 编译时安全 | `proc_macro` 宏展开生成注册代码，零运行时反射 |

---

## 12. M11 — 生态 & 企业版（持续）

### 12.1 社区

- 插件模板 + 插件目录站点
- 每月发布"mcp-kit Digest"通讯
- Contributor Ladder：Contributor → Maintainer → Committer

### 12.2 企业版（可选商业化）

**核心永远开源。** 企业版只做这些加值能力：

- 集中化管理控制台（多实例可视化）
- 工作流可视化编排
- 合规模块（等保 2.0 / GDPR 一键报告）
- 审计日志合规存储（区块链哈希链）
- 专业支持 SLA
- 托管服务（SaaS）

---

## 13. 组织与分工

### 13.1 角色（即使一个人开始也先定角色）

| 角色 | 职责 |
| --- | --- |
| Tech Lead | 架构、RFC 终审 |
| Spec Owner | `specs/` 维护、TCK 用例设计 |
| Python Lead | Python 实现 |
| TypeScript Lead | TS 实现 |
| DX Lead | CLI、DevTools、文档、示例 |
| Ops Lead | CI、发布、包管理、安全扫描 |

### 13.2 单人起步映射

在只有 avinzhang 一人时：

- 上午（RFC/Spec） → Spec Owner
- 下午（编码） → Python Lead（先）→ 后期 TS Lead
- 每周固定半天 → DX Lead（写文档 / 录视频）
- 每两周一次 → Ops Lead（处理 CI/发布）

### 13.3 引入协作后

目标：2 人 / 半年做到 1.0（Python + TS），外部 Contributor 主导 Java / Go / Rust。

---

## 14. 仓库与工程基础

### 14.1 Monorepo 结构

```
mcp-kit/
├── specs/                         # 跨语言规范（最高优先级）
├── docs/                          # 总文档
├── python/                        # uv workspace
├── typescript/                    # pnpm workspace
├── java/                          # gradle multi-module（M8 启用）
├── go/                            # go workspace（M9 启用）
├── rust/                          # cargo workspace（M10 启用）
├── examples/                      # 跨语言 Demo
│   ├── python/
│   ├── typescript/
│   └── polyglot-twins/
├── .github/
│   ├── workflows/                 # CI
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
└── tooling/                       # 辅助脚本（生成 SDK、跑 TCK）
```

### 14.2 工程化清单

- [x] 文档目录
- [ ] `pre-commit` + `ruff` + `black` + `mypy`（Python）
- [ ] `biome` 或 `eslint` + `tsc --strict`（TS）
- [ ] Release Please / Changesets 自动化发版
- [ ] GitHub Actions：
  - `ci-python.yaml` / `ci-typescript.yaml`
  - `conformance.yaml`（跑 TCK）
  - `release.yaml`
  - `codeql.yaml`（安全扫描）
  - `dependency-review.yaml`
- [ ] 依赖管理：Renovate / Dependabot
- [ ] 签名发布：PyPI attestations + npm provenance

### 14.3 质量门禁

**合入主干需全部满足：**

1. 单元测试通过，覆盖率增量不低于 70%
2. 若修改跨语言语义，TCK 全语言绿
3. 至少 1 位 Reviewer approve（涉及架构 ≥ 2 位）
4. Changelog 更新
5. 文档同步更新
6. 性能基线未回退 > 5%

---

## 15. 风险登记册（Risk Register）

| ID | 风险 | 等级 | 缓解策略 |
| --- | --- | --- | --- |
| R1 | 双语言实现拉大差距 | 高 | Spec + TCK + Release Train 三重兜底 |
| R2 | FastMCP 或官方补齐企业能力 | 中 | 聚焦"横切能力 + DX"，持续差异化 |
| R3 | 单人精力不足 | 高 | 里程碑可串行；Dogfooding 控制迭代节奏 |
| R4 | MCP 协议出现破坏性变更 | 中 | 协议层隔离；每周盯官方 Release Notes |
| R5 | 性能瓶颈（尤其 Python） | 中 | 关键路径 Rust/Cython 备选；异步全链路 |
| R6 | 社区冷启动 | 中 | 前期只做 Python + TS；内容营销（Blog/Video） |
| R7 | 安全漏洞（尤其 Sandbox） | 高 | 默认拒绝；安全扫描；SECURITY.md 响应流程 |
| R8 | 跨语言不一致被吐槽 | 中 | TCK 自动化；官方"一致性徽章" |

---

## 16. 成功标准（North Star）

**1 年后：**

- GitHub Stars ≥ 5k（Python + TS 合计）
- 月活开发者 ≥ 1k
- 生产环境案例 ≥ 10 家（至少 3 家公开露出）
- 官方示例被引用于其他开源项目 ≥ 20 处

**3 年后：**

- 成为"中文开发者提到 MCP 就会列出的前三框架"之一
- 五种语言全部 1.0
- 企业版 MRR 覆盖 3 人全职团队成本

---

## 17. 立即可做的下一步（Actionable Next Steps）

> 文档通过评审后，按此顺序逐项落地：

1. 确定项目名与 GitHub Org（建议 `mcp-kit` / `mcpress` / 自有命名）
2. 建仓，把 `docs/` + `specs/` + 本三份文档推上去
3. 起草 RFC-0001（协议定义）并公开评审
4. 完成 `python/` 工作区脚手架（`uv init` + `ruff` + `pytest`）
5. 写 `examples/hello-world`（暂用官方 SDK 包装）验证开发环境
6. 进入 M1 W1 任务

---

## 18. 附：关键 RFC 待产清单

| RFC 编号 | 主题 | 优先级 | 目标版本 |
| --- | --- | --- | --- |
| 0001 | 框架协议：总体结构 | P0 | M0 |
| 0002 | ToolDescriptor Schema | P0 | M0 |
| 0003 | 配置 Schema | P0 | M0 |
| 0004 | Context 模型 | P0 | M0 |
| 0005 | Middleware / Interceptor 模型 | P0 | M0 |
| 0006 | 错误码表 | P0 | M0 |
| 0007 | OTel 语义约定 | P1 | M2 |
| 0008 | 扩展点接口 | P1 | M1 |
| 0009 | 配置中心适配接口 | P1 | M2 |
| 0010 | 鉴权策略接口 | P1 | M1 |
| 0011 | 审计日志 Schema | P1 | M2 |
| 0012 | 插件发布规范 | P2 | M5 |
| 0013 | 跨语言一致性 TCK | P0 | M1 |
| 0014 | 部署形态指南 | P2 | M5 |

---

*Plans are nothing; planning is everything. — Eisenhower*
