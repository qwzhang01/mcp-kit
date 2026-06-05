import "reflect-metadata";
import { ErrorCodes, MCPKitError } from "./errors.js";

// ─── Types ────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export type Token = Function | string | symbol;

/**
 * IoC Container interface.
 */
export interface Container {
  /**
   * Register a factory for a given token.
   * The factory is called once (singleton) on first resolve.
   */
  register<T>(token: Token, factory: () => T): void;

  /**
   * Resolve an instance for a given token.
   * Throws MCPKIT-CORE-003 if not registered.
   */
  resolve<T>(token: Token): T;

  /**
   * Check if a token is registered.
   */
  has(token: Token): boolean;

  /**
   * Create a child container that inherits parent registrations.
   */
  createChild(): Container;
}

// ─── SimpleContainer ──────────────────────────────────────────────────────────

/**
 * Lightweight singleton IoC container backed by a Map.
 */
export class SimpleContainer implements Container {
  private readonly factories = new Map<Token, () => unknown>();
  private readonly singletons = new Map<Token, unknown>();
  private readonly parent?: Container;

  constructor(parent?: Container) {
    this.parent = parent;
  }

  register<T>(token: Token, factory: () => T): void {
    this.factories.set(token, factory as () => unknown);
    // Clear cached singleton if re-registering
    this.singletons.delete(token);
  }

  resolve<T>(token: Token): T {
    // Check local singletons cache
    if (this.singletons.has(token)) {
      return this.singletons.get(token) as T;
    }

    // Check local factories
    if (this.factories.has(token)) {
      const instance = (this.factories.get(token) as () => T)();
      this.singletons.set(token, instance);
      return instance;
    }

    // Delegate to parent
    if (this.parent?.has(token)) {
      return this.parent.resolve<T>(token);
    }

    const tokenName =
      typeof token === "function"
        ? token.name
        : String(token);

    throw new MCPKitError(
      ErrorCodes.DEPENDENCY_NOT_REGISTERED,
      `Dependency "${tokenName}" is not registered in the container`
    );
  }

  has(token: Token): boolean {
    return (
      this.factories.has(token) ||
      this.singletons.has(token) ||
      (this.parent?.has(token) ?? false)
    );
  }

  createChild(): Container {
    return new SimpleContainer(this);
  }
}

// ─── Global default container ─────────────────────────────────────────────────

let _globalContainer: SimpleContainer = new SimpleContainer();

export function getGlobalContainer(): SimpleContainer {
  return _globalContainer;
}

export function resetGlobalContainer(): void {
  _globalContainer = new SimpleContainer();
}

// ─── @Component decorator ─────────────────────────────────────────────────────

/**
 * Marks a class as a component and registers it in the global container.
 * The class is instantiated as a singleton on first resolve.
 *
 * @example
 * ```ts
 * @Component()
 * class OrderRepository { ... }
 * ```
 */
export function Component() {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  return function (target: Function): void {
    _globalContainer.register(target, () => new (target as new () => unknown)());
  };
}
