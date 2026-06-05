/**
 * Dynamic require utility for optional peer dependencies.
 *
 * When a production driver is requested but its npm package is not installed,
 * this utility throws a clear error with installation instructions,
 * instead of a cryptic "Cannot find module" error.
 */

/**
 * Dynamically import a package. If the package is not installed, throws an
 * error with a clear installation hint.
 *
 * @param packageName - The npm package name to import (e.g. "pg", "ioredis")
 * @param installHint - Optional custom install hint (defaults to `npm install <packageName>`)
 * @returns The imported module
 *
 * @example
 * ```ts
 * // Inside PostgreSQLClient:
 * const pg = await dynamicRequire("pg", "npm install pg");
 * const pool = new pg.Pool(config);
 * ```
 */
export async function dynamicRequire<T = unknown>(
  packageName: string,
  installHint?: string,
): Promise<T> {
  try {
    const mod = await import(packageName);
    // Handle both ESM default exports and CJS modules
    return (mod.default ?? mod) as T;
  } catch (err) {
    const hint = installHint ?? `npm install ${packageName}`;
    throw new Error(
      `[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. ` +
      `Please install it: ${hint}`,
    );
  }
}

/**
 * Synchronous version of dynamicRequire for use in constructors
 * where async initialization is not possible.
 *
 * Prefer `dynamicRequire()` (async) when possible.
 */
export function dynamicRequireSync<T = unknown>(
  packageName: string,
  installHint?: string,
): T {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(packageName);
    return (mod.default ?? mod) as T;
  } catch (err) {
    const hint = installHint ?? `npm install ${packageName}`;
    throw new Error(
      `[MCPKIT-PEER-DEP] Package "${packageName}" is required but not installed. ` +
      `Please install it: ${hint}`,
    );
  }
}
