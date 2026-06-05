import { z } from "zod";
import type { ToolContext } from "./types.js";
import type { Middleware } from "./middleware.js";
import { MCPKitError, ErrorCodes } from "./errors.js";

// ─── Validation Error Types ───────────────────────────────────────────────────

/**
 * Severity level for validation issues.
 */
export type ValidationSeverity = "error" | "warning";

/**
 * A single validation issue.
 */
export interface ValidationIssue {
  /** Field path (e.g., "user.email") */
  path: string[];
  /** Error message */
  message: string;
  /** Error code for programmatic handling */
  code: string;
  /** Severity level */
  severity: ValidationSeverity;
}

/**
 * Aggregated validation result.
 */
export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  /** Warnings that don't block execution */
  warnings: ValidationIssue[];
}

// ─── Custom Validator ─────────────────────────────────────────────────────────

/**
 * Custom validator function type.
 * Return an array of issues (empty = valid).
 */
export type CustomValidatorFn = (
  value: unknown,
  ctx: ValidationContext
) => ValidationIssue[] | Promise<ValidationIssue[]>;

/**
 * Context passed to custom validators.
 */
export interface ValidationContext {
  /** The full args object being validated */
  args: Record<string, unknown>;
  /** The tool name */
  toolName: string;
  /** Current field path */
  path: string[];
}

// ─── Built-in Constraint Validators ──────────────────────────────────────────

/**
 * Built-in constraint library for common validation patterns.
 */
export const Constraints = {
  /** Email format validator */
  email(): z.ZodString {
    return z.string().email();
  },

  /** URL format validator */
  url(): z.ZodString {
    return z.string().url();
  },

  /** UUID format validator */
  uuid(): z.ZodString {
    return z.string().uuid();
  },

  /** String length constraints */
  length(min: number, max?: number): z.ZodString {
    let schema = z.string().min(min);
    if (max !== undefined) schema = schema.max(max);
    return schema;
  },

  /** Numeric range constraints */
  range(min: number, max?: number): z.ZodNumber {
    let schema = z.number().min(min);
    if (max !== undefined) schema = schema.max(max);
    return schema;
  },

  /** Regex pattern validator */
  pattern(regex: RegExp, message?: string): z.ZodString {
    return z.string().regex(regex, message);
  },

  /** Enum validator */
  enum<T extends [string, ...string[]]>(values: T): z.ZodEnum<T> {
    return z.enum(values);
  },

  /** Non-empty string */
  nonEmpty(): z.ZodString {
    return z.string().min(1);
  },

  /** Positive number */
  positive(): z.ZodNumber {
    return z.number().positive();
  },

  /** Non-negative number */
  nonNegative(): z.ZodNumber {
    return z.number().nonnegative();
  },

  /** Integer validator */
  integer(): z.ZodNumber {
    return z.number().int();
  },
} as const;

// ─── Internationalized Error Messages ────────────────────────────────────────

/**
 * Supported locales for validation error messages.
 */
export type SupportedLocale = "en" | "zh-CN" | "ja" | "ko";

/**
 * Validation error message catalog.
 */
export type MessageCatalog = Record<string, Record<SupportedLocale, string>>;

const defaultMessages: MessageCatalog = {
  "MCPKIT-VAL-001": {
    "en": "Validation failed",
    "zh-CN": "数据验证失败",
    "ja": "バリデーションに失敗しました",
    "ko": "유효성 검사 실패",
  },
  "required": {
    "en": "This field is required",
    "zh-CN": "此字段为必填项",
    "ja": "このフィールドは必須です",
    "ko": "이 필드는 필수입니다",
  },
  "invalid_type": {
    "en": "Invalid type",
    "zh-CN": "类型无效",
    "ja": "無効な型です",
    "ko": "유효하지 않은 유형",
  },
  "too_small": {
    "en": "Value is too small",
    "zh-CN": "值太小",
    "ja": "値が小さすぎます",
    "ko": "값이 너무 작습니다",
  },
  "too_big": {
    "en": "Value is too large",
    "zh-CN": "值太大",
    "ja": "値が大きすぎます",
    "ko": "값이 너무 큽니다",
  },
};

/**
 * Internationalized validation message resolver.
 */
export class I18nMessageResolver {
  private readonly catalog: MessageCatalog;
  private locale: SupportedLocale;

  constructor(locale: SupportedLocale = "en", extraMessages?: MessageCatalog) {
    this.locale = locale;
    this.catalog = { ...defaultMessages, ...extraMessages };
  }

  setLocale(locale: SupportedLocale): void {
    this.locale = locale;
  }

  resolve(code: string, fallback?: string): string {
    const entry = this.catalog[code];
    if (!entry) return fallback ?? code;
    return entry[this.locale] ?? entry["en"] ?? fallback ?? code;
  }
}

// ─── Custom Validator Registry ────────────────────────────────────────────────

/**
 * Registry for custom validators.
 * Validators are keyed by name and can be applied to specific tools or globally.
 */
export class ValidatorRegistry {
  private readonly validators = new Map<string, CustomValidatorFn>();

  /**
   * Register a custom validator.
   */
  register(name: string, fn: CustomValidatorFn): void {
    this.validators.set(name, fn);
  }

  /**
   * Get a registered validator by name.
   */
  get(name: string): CustomValidatorFn | undefined {
    return this.validators.get(name);
  }

  /**
   * Run all registered validators for a given value.
   */
  async runAll(
    value: unknown,
    ctx: ValidationContext
  ): Promise<ValidationIssue[]> {
    const issues: ValidationIssue[] = [];
    for (const fn of this.validators.values()) {
      const result = await fn(value, ctx);
      issues.push(...result);
    }
    return issues;
  }
}

// ─── Schema Evolution Support ─────────────────────────────────────────────────

/**
 * Marks a field as deprecated in the schema.
 * Deprecated fields are still accepted but generate warnings.
 */
export function deprecated<T extends z.ZodTypeAny>(schema: T, message?: string): T {
  return schema.describe(`[DEPRECATED] ${message ?? "This field is deprecated and will be removed in a future version."}`);
}

/**
 * Wraps a schema to make it backward-compatible by accepting both old and new formats.
 */
export function backwardCompatible<T extends z.ZodTypeAny, U extends z.ZodTypeAny>(
  newSchema: T,
  oldSchema: U
): z.ZodUnion<[T, U]> {
  return z.union([newSchema, oldSchema]);
}

// ─── Enhanced ValidationMiddleware ───────────────────────────────────────────

/**
 * Enhanced validation middleware with i18n support, custom validators,
 * and aggregated error reporting.
 *
 * Runs at order=100 (same as built-in ValidationMiddleware).
 * Use this instead of ValidationMiddleware for advanced validation features.
 */
export class EnhancedValidationMiddleware implements Middleware {
  readonly order = 100;
  readonly name = "EnhancedValidationMiddleware";
  readonly tags = ["validation"];

  constructor(
    private readonly schemas: Map<string, z.ZodObject<z.ZodRawShape>>,
    private readonly options: {
      locale?: SupportedLocale;
      validatorRegistry?: ValidatorRegistry;
      extraMessages?: MessageCatalog;
      /** If true, warnings don't block execution (default: true) */
      warningsNonBlocking?: boolean;
    } = {}
  ) {}

  async execute(ctx: ToolContext, next: () => Promise<unknown>): Promise<unknown> {
    const schema = this.schemas.get(ctx.tool.name);
    const issues: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    if (schema) {
      const result = schema.safeParse(ctx.args);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            path: issue.path.map(String),
            message: issue.message,
            code: issue.code,
            severity: "error",
          });
        }
      } else {
        ctx.args = result.data as Record<string, unknown>;

        // Check for deprecated fields (generate warnings)
        for (const [key, value] of Object.entries(ctx.args)) {
          const fieldSchema = schema.shape[key];
          if (fieldSchema?.description?.startsWith("[DEPRECATED]")) {
            warnings.push({
              path: [key],
              message: fieldSchema.description,
              code: "deprecated_field",
              severity: "warning",
            });
          }
        }
      }
    }

    // Run custom validators
    if (this.options.validatorRegistry) {
      const validationCtx: ValidationContext = {
        args: ctx.args,
        toolName: ctx.tool.name,
        path: [],
      };
      const customIssues = await this.options.validatorRegistry.runAll(ctx.args, validationCtx);
      for (const issue of customIssues) {
        if (issue.severity === "warning") {
          warnings.push(issue);
        } else {
          issues.push(issue);
        }
      }
    }

    // Attach warnings to context for downstream use
    if (warnings.length > 0) {
      ctx.attributes.set("__validationWarnings__", warnings);
    }

    // Throw if there are blocking errors
    if (issues.length > 0) {
      throw new MCPKitError(
        ErrorCodes.VALIDATION_FAILED,
        `Validation failed for tool "${ctx.tool.name}": ${issues.map((i) => i.message).join("; ")}`,
        { details: { issues, warnings } }
      );
    }

    return next();
  }
}

// ─── @Validator decorator ─────────────────────────────────────────────────────

/**
 * Global validator registry instance.
 */
export const globalValidatorRegistry = new ValidatorRegistry();

/**
 * Decorator that registers a function as a custom validator.
 *
 * @example
 * ```ts
 * @Validator("order-id-format")
 * function validateOrderId(value: unknown, ctx: ValidationContext): ValidationIssue[] {
 *   if (typeof value !== "string" || !value.startsWith("O")) {
 *     return [{ path: [], message: "Order ID must start with 'O'", code: "invalid_format", severity: "error" }];
 *   }
 *   return [];
 * }
 * ```
 */
export function Validator(name: string) {
  return function (target: CustomValidatorFn) {
    globalValidatorRegistry.register(name, target);
    return target;
  };
}
