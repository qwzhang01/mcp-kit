/**
 * FileSystem Integration for mcp-kit.
 *
 * Provides:
 * - FileSystemAdapter interface (for virtual file systems)
 * - LocalFileSystemAdapter (fs/promises based)
 * - Sandbox path enforcement (allowedRoots)
 * - Built-in MCP Tools: fs_read, fs_write, fs_list, fs_search, fs_grep
 * - MIME type detection
 * - IntegrationModule lifecycle support
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { IntegrationModule } from "./application.js";

// ─── FileSystemAdapter Interface ──────────────────────────────────────────────

export interface FileEntry {
  name: string;
  path: string;
  type: "file" | "directory";
  size?: number;
}

export interface FileSystemAdapter {
  read(filePath: string): Promise<Buffer>;
  write(filePath: string, content: string | Buffer): Promise<void>;
  list(dirPath: string): Promise<FileEntry[]>;
  delete(filePath: string): Promise<void>;
  exists(filePath: string): Promise<boolean>;
  stat(filePath: string): Promise<{ size: number; isDirectory: boolean }>;
}

// ─── LocalFileSystemAdapter ───────────────────────────────────────────────────

/**
 * Local file system adapter using Node.js fs/promises.
 */
export class LocalFileSystemAdapter implements FileSystemAdapter {
  async read(filePath: string): Promise<Buffer> {
    return fs.readFile(filePath);
  }

  async write(filePath: string, content: string | Buffer): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content);
  }

  async list(dirPath: string): Promise<FileEntry[]> {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.join(dirPath, entry.name);
        let size: number | undefined;
        if (entry.isFile()) {
          try {
            const stat = await fs.stat(fullPath);
            size = stat.size;
          } catch {
            // ignore
          }
        }
        return {
          name: entry.name,
          path: fullPath,
          type: entry.isDirectory() ? "directory" : "file",
          size,
        } as FileEntry;
      })
    );
  }

  async delete(filePath: string): Promise<void> {
    await fs.unlink(filePath);
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async stat(filePath: string): Promise<{ size: number; isDirectory: boolean }> {
    const stat = await fs.stat(filePath);
    return { size: stat.size, isDirectory: stat.isDirectory() };
  }
}

// ─── Sandbox Path Validation ──────────────────────────────────────────────────

/**
 * Validate that a path is within one of the allowed roots.
 * Throws MCPKIT-INTEGR-FS-001 if the path is outside all allowed roots.
 */
export function validateSandboxPath(filePath: string, allowedRoots: string[]): string {
  const resolved = path.resolve(filePath);
  const isAllowed = allowedRoots.some((root) => {
    const resolvedRoot = path.resolve(root);
    return resolved.startsWith(resolvedRoot + path.sep) || resolved === resolvedRoot;
  });

  if (!isAllowed) {
    throw new Error(
      `[MCPKIT-INTEGR-FS-001] Path traversal denied: "${resolved}" is outside allowed roots`
    );
  }

  return resolved;
}

// ─── MIME Type Detection ──────────────────────────────────────────────────────

const MIME_MAP: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".ts": "application/typescript",
  ".json": "application/json",
  ".xml": "application/xml",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".csv": "text/csv",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
  ".tar": "application/x-tar",
  ".gz": "application/gzip",
};

export function detectMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? "application/octet-stream";
}

// ─── FileSystemIntegration ────────────────────────────────────────────────────

export interface FileSystemIntegrationConfig {
  /** Allowed root directories (absolute paths). All file operations are sandboxed to these. */
  allowedRoots: string[];
  /** Max file size for fs_read in bytes (default: 10MB) */
  maxFileSizeBytes?: number;
  /** Max results for fs_search (default: 100) */
  maxSearchResults?: number;
  /** Max files to scan for fs_grep (default: 50) */
  maxGrepFiles?: number;
  /** Max matches per file for fs_grep (default: 20) */
  maxMatchesPerFile?: number;
  /** Custom file system adapter (default: LocalFileSystemAdapter) */
  adapter?: FileSystemAdapter;
}

export interface FsReadResult {
  content: string;
  mimeType: string;
  size: number;
}

export interface FsListEntry {
  name: string;
  path: string;
  type: "file" | "directory";
  size?: number;
}

export interface GrepMatch {
  file: string;
  line: number;
  content: string;
}

/**
 * FileSystem integration module.
 * Provides sandboxed file operations and built-in MCP Tools.
 *
 * @example
 * ```ts
 * const fsIntegration = new FileSystemIntegration({
 *   allowedRoots: ["/data/workspace"],
 * });
 * app.registerIntegration(fsIntegration);
 * ```
 */
export class FileSystemIntegration implements IntegrationModule {
  private readonly adapter: FileSystemAdapter;
  private readonly allowedRoots: string[];
  private readonly maxFileSizeBytes: number;
  private readonly maxSearchResults: number;
  private readonly maxGrepFiles: number;
  private readonly maxMatchesPerFile: number;

  constructor(private readonly config: FileSystemIntegrationConfig) {
    if (!config.allowedRoots || config.allowedRoots.length === 0) {
      throw new Error("FileSystemIntegration: at least one allowedRoot is required");
    }
    this.adapter = config.adapter ?? new LocalFileSystemAdapter();
    this.allowedRoots = config.allowedRoots;
    this.maxFileSizeBytes = config.maxFileSizeBytes ?? 10 * 1024 * 1024; // 10MB
    this.maxSearchResults = config.maxSearchResults ?? 100;
    this.maxGrepFiles = config.maxGrepFiles ?? 50;
    this.maxMatchesPerFile = config.maxMatchesPerFile ?? 20;
  }

  async onInit(): Promise<void> {
    // Validate that all allowed roots exist
    for (const root of this.allowedRoots) {
      const exists = await this.adapter.exists(root);
      if (!exists) {
        throw new Error(
          `[MCPKIT-INTEGR-FS-003] Allowed root does not exist: "${root}"`
        );
      }
    }
  }

  async onShutdown(): Promise<void> {
    // No persistent connections to close
  }

  getAdapter(): FileSystemAdapter {
    return this.adapter;
  }

  private validatePath(filePath: string): string {
    return validateSandboxPath(filePath, this.allowedRoots);
  }

  /**
   * Read a file and return its content with MIME type.
   * Throws MCPKIT-INTEGR-FS-002 if the file exceeds maxFileSizeBytes.
   */
  async read(filePath: string): Promise<FsReadResult> {
    const resolved = this.validatePath(filePath);
    const stat = await this.adapter.stat(resolved);

    if (stat.size > this.maxFileSizeBytes) {
      throw new Error(
        `[MCPKIT-INTEGR-FS-002] File too large: ${stat.size} bytes exceeds limit of ${this.maxFileSizeBytes} bytes`
      );
    }

    const buffer = await this.adapter.read(resolved);
    const mimeType = detectMimeType(resolved);

    return {
      content: buffer.toString("utf-8"),
      mimeType,
      size: stat.size,
    };
  }

  /**
   * Write content to a file, creating parent directories if needed.
   */
  async write(filePath: string, content: string): Promise<void> {
    const resolved = this.validatePath(filePath);
    await this.adapter.write(resolved, content);
  }

  /**
   * List directory contents.
   */
  async list(
    dirPath: string,
    options: { recursive?: boolean; maxDepth?: number } = {}
  ): Promise<FsListEntry[]> {
    const resolved = this.validatePath(dirPath);
    return this._listRecursive(resolved, options.recursive ?? false, options.maxDepth ?? 3, 0);
  }

  private async _listRecursive(
    dirPath: string,
    recursive: boolean,
    maxDepth: number,
    currentDepth: number
  ): Promise<FsListEntry[]> {
    const entries = await this.adapter.list(dirPath);
    const result: FsListEntry[] = [];

    for (const entry of entries) {
      result.push({
        name: entry.name,
        path: entry.path,
        type: entry.type,
        size: entry.size,
      });

      if (recursive && entry.type === "directory" && currentDepth < maxDepth) {
        const children = await this._listRecursive(
          entry.path,
          recursive,
          maxDepth,
          currentDepth + 1
        );
        result.push(...children);
      }
    }

    return result;
  }

  /**
   * Search for files by name pattern (glob-like: supports * wildcard).
   */
  async search(
    dirPath: string,
    pattern: string,
    options: { maxResults?: number } = {}
  ): Promise<string[]> {
    const resolved = this.validatePath(dirPath);
    const maxResults = options.maxResults ?? this.maxSearchResults;
    const results: string[] = [];
    const regex = new RegExp("^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$");

    await this._searchRecursive(resolved, regex, results, maxResults);
    return results;
  }

  private async _searchRecursive(
    dirPath: string,
    pattern: RegExp,
    results: string[],
    maxResults: number
  ): Promise<void> {
    if (results.length >= maxResults) return;

    let entries: FileEntry[];
    try {
      entries = await this.adapter.list(dirPath);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxResults) break;
      if (entry.type === "file" && pattern.test(entry.name)) {
        results.push(entry.path);
      } else if (entry.type === "directory") {
        await this._searchRecursive(entry.path, pattern, results, maxResults);
      }
    }
  }

  /**
   * Search for a string or regex pattern within files.
   */
  async grep(
    dirPath: string,
    pattern: string,
    options: { isRegex?: boolean; maxFiles?: number; maxMatchesPerFile?: number } = {}
  ): Promise<GrepMatch[]> {
    const resolved = this.validatePath(dirPath);
    const maxFiles = options.maxFiles ?? this.maxGrepFiles;
    const maxMatchesPerFile = options.maxMatchesPerFile ?? this.maxMatchesPerFile;

    const regex = options.isRegex
      ? new RegExp(pattern)
      : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

    const files: string[] = [];
    await this._collectFiles(resolved, files, maxFiles);

    const matches: GrepMatch[] = [];
    for (const file of files) {
      try {
        const buffer = await this.adapter.read(file);
        const lines = buffer.toString("utf-8").split("\n");
        let fileMatches = 0;

        for (let i = 0; i < lines.length; i++) {
          if (fileMatches >= maxMatchesPerFile) break;
          if (regex.test(lines[i])) {
            matches.push({ file, line: i + 1, content: lines[i] });
            fileMatches++;
          }
        }
      } catch {
        // Skip unreadable files
      }
    }

    return matches;
  }

  private async _collectFiles(
    dirPath: string,
    files: string[],
    maxFiles: number
  ): Promise<void> {
    if (files.length >= maxFiles) return;

    let entries: FileEntry[];
    try {
      entries = await this.adapter.list(dirPath);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      if (entry.type === "file") {
        files.push(entry.path);
      } else if (entry.type === "directory") {
        await this._collectFiles(entry.path, files, maxFiles);
      }
    }
  }
}
