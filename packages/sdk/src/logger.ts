// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

/**
 * Structured logger for MCP servers.
 * Writes to stderr (stdout is reserved for MCP protocol).
 */
export class Logger {
  constructor(private name: string) {}

  info(msg: string): void {
    process.stderr.write(`[${this.name}] ${msg}\n`);
  }

  warn(msg: string): void {
    process.stderr.write(`[${this.name}] ⚠️  ${msg}\n`);
  }

  error(msg: string): void {
    process.stderr.write(`[${this.name}] ❌ ${msg}\n`);
  }

  debug(msg: string): void {
    if (process.env.DEBUG) {
      process.stderr.write(`[${this.name}] 🐛 ${msg}\n`);
    }
  }
}