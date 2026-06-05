# ts-order-service

Enterprise-grade [mcp-kit](../../typescript) example — demonstrates dependency injection, multiple tools, custom middleware, class decorators, and configuration-driven startup.

## Business context

A fictional order management MCP server that lets LLM agents query order data. Demonstrates:

- **Dependency Injection** — `OrderRepository` injected into tools via `@Inject()` / `@McpInject()`
- **Input Validation** — zod schemas with regex, enum, and optional fields
- **Custom Middleware** — `AuditMiddleware` logs traceId + tool name + elapsed time
- **Class Decorators** — `@McpTools` / `@McpTool` class-based tool organization
- **Config-driven startup** — `McpApplication.fromConfig("mcp.yaml")` for zero-code registration
- **Test isolation** — `McpTestContext.mock()` replaces real dependencies in tests

## Directory structure

```
ts-order-service/
├── mcp.yaml                              # Full configuration example
├── src/
│   ├── index.ts                          # Application entry point (code-based)
│   ├── repositories/
│   │   └── order.repository.ts           # In-memory order store
│   ├── tools/
│   │   ├── get-order.tool.ts             # getOrder tool (function style)
│   │   ├── list-orders.tool.ts           # listOrders tool (function style)
│   │   └── order.tools.ts               # OrderTools class (@McpTools style)
│   └── middleware/
│       └── audit.middleware.ts           # Audit logging middleware
└── tests/
    ├── get-order.test.ts
    ├── list-orders.test.ts
    └── audit.middleware.test.ts
```

## Tools

| Tool | Description | Input |
|------|-------------|-------|
| `get_order` | Retrieve a single order by ID | `orderId: string` (format: `O` + 10 digits) |
| `list_orders` | List orders, optionally filtered by status | `status?: "PAID" \| "PENDING" \| "CANCELLED"` |

## Run tests

```bash
# From repo root
pnpm --filter "@mcp-kit/core" build   # build core library first
pnpm --filter "ts-order-service" test
```

Output:

```
✓ tests/get-order.test.ts (6 tests)
✓ tests/list-orders.test.ts (6 tests)
✓ tests/audit.middleware.test.ts (5 tests)
Tests  17 passed (17)
```

## Key patterns

### Dependency injection

```ts
// Register the repository
app.register(OrderRepository);

// Tool function with @Inject
export async function getOrder(orderId: string, repo: OrderRepository) {
  return repo.findById(orderId);
}
// Apply @Inject manually (bundler-compatible)
const paramTypes: unknown[] = [];
paramTypes[1] = OrderRepository;
Reflect.defineMetadata("design:paramtypes", paramTypes, getOrder);
Inject()(getOrder, undefined, 1);
```

### Custom middleware

```ts
export class AuditMiddleware implements Middleware {
  readonly order = 200;  // runs after ValidationMiddleware (order=100)

  async execute(ctx: ToolContext, next: () => Promise<unknown>) {
    const start = Date.now();
    try {
      const result = await next();
      process.stderr.write(`[AUDIT] ${ctx.traceId} ${ctx.tool.name} ok ${Date.now()-start}ms\n`);
      return result;
    } catch (err) {
      process.stderr.write(`[AUDIT] ${ctx.traceId} ${ctx.tool.name} error\n`);
      throw err;
    }
  }
}
```

### Testing with mocks

```ts
const ctx = McpTestContext.withApp(app);

// Replace real repository with a mock
ctx.mock(OrderRepository, {
  findById: () => ({ id: "O1234567890", status: "PAID", amount: 99.99 }),
  findAll: () => [],
  save: () => {},
});

const result = await ctx.callTool("get_order", { orderId: "O1234567890" });
```

### Class decorator style (`order.tools.ts`)

The `src/tools/order.tools.ts` file shows the same tools organized as a class:

```ts
import { McpTools, McpTool, McpParam, McpInject } from "@mcp-kit/core";

export class OrderTools {
  async getOrder(orderId: string, repo: OrderRepository) {
    return repo.findById(orderId);
  }
  async listOrders(status: string | undefined, repo: OrderRepository) {
    return repo.findAll(status);
  }
}

// Apply decorators manually
McpTools()(OrderTools);
McpParam(z.string())(OrderTools.prototype.getOrder, undefined, 0);
McpInject()(OrderTools.prototype.getOrder, undefined, 1);
McpTool({ description: "Get an order by ID" })(OrderTools.prototype.getOrder);
// ... (see order.tools.ts for full example)

// Register all tools at once
app.registerTools(OrderTools);
```

### Configuration-driven startup (`mcp.yaml`)

Instead of writing registration code, use `mcp.yaml`:

```yaml
app:
  name: order-service
  version: "1.0.0"
tools:
  - class: "./dist/tools/order.tools.js#OrderTools"
middleware:
  - class: "./dist/middleware/audit.middleware.js#AuditMiddleware"
container:
  - class: "./dist/repositories/order.repository.js#OrderRepository"
```

```ts
// src/index-config.ts
import { McpApplication } from "@mcp-kit/core";

const app = await McpApplication.fromConfig("mcp.yaml");
await app.run();
```

