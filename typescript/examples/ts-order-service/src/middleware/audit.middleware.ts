import type { Middleware, ToolContext } from "@mcp-kit/core";

/**
 * AuditMiddleware: logs traceId, tool name, and execution time for every tool call.
 * Runs at order=200 (after ValidationMiddleware at order=100).
 */
export class AuditMiddleware implements Middleware {
  readonly order = 200;
  readonly name = "AuditMiddleware";

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const startTime = Date.now();

    try {
      const result = await next();
      const elapsed = Date.now() - startTime;

      // Log to stderr to avoid interfering with MCP stdio protocol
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
