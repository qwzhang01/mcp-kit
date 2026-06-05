import type { ToolContext, UserPrincipal } from "./types.js";
import type { Middleware } from "./middleware.js";
import { mergeToolMiddlewareMeta } from "./middleware.js";
import { MCPKitError, ErrorCodes } from "./errors.js";

// ─── Core Auth Types ──────────────────────────────────────────────────────────

/**
 * Represents an incoming request for authentication purposes.
 */
export interface IncomingRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Optional raw token extracted from the request */
  token?: string;
  /** Optional tenant identifier */
  tenantId?: string;
}

/**
 * Authentication decision result.
 */
export type AuthDecision = "allow" | "deny";

/**
 * Authorization policy evaluation result.
 */
export interface PolicyDecision {
  decision: AuthDecision;
  reason?: string;
}

// ─── AuthStrategy interface (Module 5 §5.2) ──────────────────────────────────

/**
 * Authentication strategy interface.
 * Implement this to add custom authentication mechanisms.
 *
 * @example
 * ```ts
 * class ApiKeyStrategy implements AuthStrategy {
 *   name = "api-key";
 *   async authenticate(req: IncomingRequest): Promise<UserPrincipal | null> {
 *     const key = req.headers["x-api-key"] as string;
 *     return key === "secret" ? { id: "user1", roles: ["admin"] } : null;
 *   }
 * }
 * ```
 */
export interface AuthStrategy {
  /** Unique name for this strategy */
  name: string;
  /**
   * Attempt to authenticate the request.
   * Return a UserPrincipal on success, or null if this strategy cannot authenticate.
   */
  authenticate(req: IncomingRequest): Promise<UserPrincipal | null>;
}

/**
 * Authorization policy interface.
 */
export interface AuthorizationPolicy {
  evaluate(ctx: ToolContext, requirement: AuthRequirement): PolicyDecision;
}

/**
 * Authorization requirement attached to a tool.
 */
export interface AuthRequirement {
  /** Required OAuth2 scopes (any one is sufficient unless allScopes=true) */
  scopes?: string[];
  /** Require ALL listed scopes (default: false = any one is sufficient) */
  allScopes?: boolean;
  /** Required roles (any one is sufficient) */
  roles?: string[];
  /** ABAC policy expression (CEL-like string) */
  policy?: string;
  /** Row-level filter: extra query conditions applied to tool results */
  rowFilter?: (ctx: ToolContext, args: Record<string, unknown>) => Record<string, unknown>;
}

// ─── Built-in Strategies ──────────────────────────────────────────────────────

/**
 * API Key authentication strategy.
 * Reads the key from the `x-api-key` header and validates against a set of valid keys.
 */
export class ApiKeyStrategy implements AuthStrategy {
  readonly name = "api-key";

  constructor(
    private readonly validKeys: Map<string, UserPrincipal>
  ) {}

  async authenticate(req: IncomingRequest): Promise<UserPrincipal | null> {
    const key = req.headers["x-api-key"];
    if (!key || typeof key !== "string") return null;
    return this.validKeys.get(key) ?? null;
  }
}

/**
 * JWT Bearer token authentication strategy.
 * Validates JWT tokens and extracts user identity from claims.
 *
 * Note: This is a lightweight implementation. For production use,
 * configure with proper JWKS endpoint and claim validation.
 */
export class JwtStrategy implements AuthStrategy {
  readonly name = "jwt";

  constructor(
    private readonly options: {
      /** Function to verify a JWT and return decoded payload, or null if invalid */
      verify: (token: string) => Promise<Record<string, unknown> | null>;
      /** Claim name for user ID (default: "sub") */
      subClaim?: string;
      /** Claim name for roles (default: "roles") */
      rolesClaim?: string;
      /** Claim name for tenant ID (default: "tenant_id") */
      tenantClaim?: string;
    }
  ) {}

  async authenticate(req: IncomingRequest): Promise<UserPrincipal | null> {
    const authHeader = req.headers["authorization"];
    if (!authHeader || typeof authHeader !== "string") return null;
    if (!authHeader.startsWith("Bearer ")) return null;

    const token = authHeader.slice(7);
    const payload = await this.options.verify(token);
    if (!payload) return null;

    const subClaim = this.options.subClaim ?? "sub";
    const rolesClaim = this.options.rolesClaim ?? "roles";
    const tenantClaim = this.options.tenantClaim ?? "tenant_id";

    const id = payload[subClaim] as string;
    if (!id) return null;

    return {
      id,
      roles: Array.isArray(payload[rolesClaim]) ? (payload[rolesClaim] as string[]) : [],
      tenantId: payload[tenantClaim] as string | undefined,
      ...payload,
    };
  }
}

/**
 * Composite strategy: tries multiple strategies in order, returns first success.
 * Implements "API Key OR JWT" style authentication.
 */
export class CompositeAuthStrategy implements AuthStrategy {
  readonly name = "composite";

  constructor(private readonly strategies: AuthStrategy[]) {}

  async authenticate(req: IncomingRequest): Promise<UserPrincipal | null> {
    for (const strategy of this.strategies) {
      const principal = await strategy.authenticate(req);
      if (principal) return principal;
    }
    return null;
  }
}

// ─── RBAC ─────────────────────────────────────────────────────────────────────

/**
 * Role-Based Access Control (RBAC) policy.
 * Checks if the user has any of the required roles.
 */
export class RbacPolicy implements AuthorizationPolicy {
  evaluate(ctx: ToolContext, requirement: AuthRequirement): PolicyDecision {
    const { roles } = requirement;
    if (!roles || roles.length === 0) {
      return { decision: "allow" };
    }

    const userRoles = ctx.user?.roles ?? [];
    const hasRole = roles.some((r) => userRoles.includes(r));

    if (!hasRole) {
      return {
        decision: "deny",
        reason: `User lacks required roles: [${roles.join(", ")}]. User has: [${userRoles.join(", ")}]`,
      };
    }

    return { decision: "allow" };
  }
}

/**
 * Scope-based authorization policy (OAuth2 style).
 * Checks if the user has the required scopes.
 */
export class ScopePolicy implements AuthorizationPolicy {
  evaluate(ctx: ToolContext, requirement: AuthRequirement): PolicyDecision {
    const { scopes, allScopes } = requirement;
    if (!scopes || scopes.length === 0) {
      return { decision: "allow" };
    }

    const userScopes = (ctx.user?.scopes as string[] | undefined) ?? [];
    const check = allScopes
      ? scopes.every((s) => userScopes.includes(s))
      : scopes.some((s) => userScopes.includes(s));

    if (!check) {
      return {
        decision: "deny",
        reason: `User lacks required scopes: [${scopes.join(", ")}]. User has: [${userScopes.join(", ")}]`,
      };
    }

    return { decision: "allow" };
  }
}

/**
 * Attribute-Based Access Control (ABAC) policy.
 * Evaluates a simple expression against the tool context.
 *
 * Supported expression syntax (subset of CEL):
 * - `user.id == "admin"` — compare user attribute
 * - `user.dept == resource.dept` — cross-attribute comparison
 * - `user.roles.includes("admin")` — role check
 */
export class AbacPolicy implements AuthorizationPolicy {
  evaluate(ctx: ToolContext, requirement: AuthRequirement): PolicyDecision {
    const { policy } = requirement;
    if (!policy) return { decision: "allow" };

    try {
      // Simple expression evaluator using Function constructor
      // In production, replace with a proper CEL/Rego evaluator
      const evalCtx = {
        user: ctx.user ?? {},
        resource: { tool: ctx.tool.name, ...ctx.args },
        args: ctx.args,
      };

      // Build a safe evaluation function
      const keys = Object.keys(evalCtx);
      const values = Object.values(evalCtx);
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const fn = new Function(...keys, `"use strict"; return !!(${policy});`);
      const result = fn(...values) as boolean;

      return result
        ? { decision: "allow" }
        : { decision: "deny", reason: `ABAC policy denied: ${policy}` };
    } catch (err) {
      return {
        decision: "deny",
        reason: `ABAC policy evaluation error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}

// ─── Tenant Isolation ─────────────────────────────────────────────────────────

/**
 * Tenant context extracted from a request.
 */
export interface TenantContext {
  tenantId: string;
  [key: string]: unknown;
}

/**
 * Extracts tenant context from the tool context.
 * Returns null if no tenant information is available.
 */
export function extractTenantContext(ctx: ToolContext): TenantContext | null {
  const tenantId = ctx.user?.tenantId as string | undefined;
  if (!tenantId) return null;
  return { tenantId, ...ctx.user };
}

// ─── AuthMiddleware ───────────────────────────────────────────────────────────

/**
 * Authentication & Authorization middleware.
 * Runs at order=10 (very early in the pipeline).
 *
 * Reads authentication configuration from the tool's middleware metadata
 * (set via @RequireAuth decorator) and enforces it.
 */
export class AuthMiddleware implements Middleware {
  readonly order = 10;
  readonly name = "AuthMiddleware";
  readonly tags = ["security", "authentication"];

  private readonly policies: AuthorizationPolicy[];

  constructor(
    private readonly strategy: AuthStrategy,
    policies?: AuthorizationPolicy[]
  ) {
    this.policies = policies ?? [new RbacPolicy(), new ScopePolicy(), new AbacPolicy()];
  }

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const { getToolMiddlewareMeta } = await import("./middleware.js");
    const fn = ctx.attributes.get("__toolFn__") as ((...args: unknown[]) => unknown) | undefined;
    const meta = fn ? getToolMiddlewareMeta(fn) : {};
    const authReq = meta.auth;

    // If no auth requirement on this tool, skip
    if (!authReq) {
      return next();
    }

    // Authenticate: extract principal from context attributes
    const incomingReq = ctx.attributes.get("__request__") as IncomingRequest | undefined;
    if (!incomingReq) {
      throw new MCPKitError(
        ErrorCodes.AUTH_FAILED,
        "Authentication required but no request context available"
      );
    }

    const principal = await this.strategy.authenticate(incomingReq);
    if (!principal) {
      throw new MCPKitError(
        ErrorCodes.AUTH_FAILED,
        "Authentication failed: no valid credentials provided"
      );
    }

    // Attach principal to context
    ctx.user = principal;

    // Authorize: evaluate all policies
    const requirement: AuthRequirement = {
      scopes: authReq.scopes,
      roles: authReq.roles,
      policy: authReq.policy,
    };

    for (const policy of this.policies) {
      const decision = policy.evaluate(ctx, requirement);
      if (decision.decision === "deny") {
        throw new MCPKitError(
          ErrorCodes.AUTH_FORBIDDEN,
          `Authorization denied: ${decision.reason ?? "insufficient permissions"}`
        );
      }
    }

    // Apply row-level filter if configured
    if (authReq.rowFilter) {
      const filter = authReq.rowFilter as Record<string, unknown>;
      ctx.attributes.set("__rowFilter__", filter);
    }

    return next();
  }
}

// ─── @RequireAuth decorator ───────────────────────────────────────────────────

/**
 * Options for the @RequireAuth decorator.
 */
export interface RequireAuthOptions {
  /** Required OAuth2 scopes */
  scopes?: string[];
  /** Require ALL listed scopes (default: false = any one is sufficient) */
  allScopes?: boolean;
  /** Required roles */
  roles?: string[];
  /** ABAC policy expression */
  policy?: string;
  /** Row-level filter applied to tool results */
  rowFilter?: Record<string, unknown>;
}

/**
 * Decorator that marks a tool as requiring authentication and authorization.
 *
 * @example
 * ```ts
 * @Tool({ description: "Get order details" })
 * @RequireAuth({ scopes: ["order:read"], roles: ["analyst", "admin"] })
 * async function getOrder(orderId: string) { ... }
 * ```
 */
export function RequireAuth(options: RequireAuthOptions = {}) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function) {
    mergeToolMiddlewareMeta(target, {
      auth: {
        scopes: options.scopes,
        roles: options.roles,
        policy: options.policy,
        rowFilter: options.rowFilter,
      },
    });
  };
}
