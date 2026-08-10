// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
/**
 * Structured logger for MCP servers.
 * Writes to stderr (stdout is reserved for MCP protocol).
 */
export class Logger {
    name;
    constructor(name) {
        this.name = name;
    }
    info(msg) {
        process.stderr.write(`[${this.name}] ${msg}\n`);
    }
    warn(msg) {
        process.stderr.write(`[${this.name}] ⚠️  ${msg}\n`);
    }
    error(msg) {
        process.stderr.write(`[${this.name}] ❌ ${msg}\n`);
    }
    debug(msg) {
        if (process.env.DEBUG) {
            process.stderr.write(`[${this.name}] 🐛 ${msg}\n`);
        }
    }
}
