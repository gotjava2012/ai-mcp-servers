// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { keychainGet } from "./auth.js";
import { Logger } from "./logger.js";
export { z };
/**
 * Base class for all MCP servers in the ai-mcp-servers toolkit.
 * Handles startup validation, health, and transport setup.
 */
export class SlyMcpServer {
    server;
    logger;
    options;
    constructor(options) {
        this.options = options;
        this.logger = new Logger(options.name);
        this.server = new McpServer({
            name: options.name,
            version: options.version || "3.0.0",
        });
        // Never fail silently
        process.on("unhandledRejection", (err) => {
            this.logger.error(`UNHANDLED REJECTION: ${err?.message || err}`);
        });
        process.on("uncaughtException", (err) => {
            this.logger.error(`UNCAUGHT EXCEPTION: ${err.message}`);
            process.exit(1);
        });
    }
    /**
     * Register a tool with typed schema and handler.
     */
    tool(def) {
        this.server.tool(def.name, def.description, def.schema, async (args) => {
            try {
                const result = await def.handler(args);
                const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
                return { content: [{ type: "text", text }] };
            }
            catch (err) {
                this.logger.error(`${def.name} failed: ${err.message}`);
                return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
            }
        });
    }
    /**
     * Validate required environment and credentials before starting.
     */
    validate() {
        // Check required env vars
        const missing = [];
        for (const envVar of this.options.requiredEnv || []) {
            if (!process.env[envVar] && !keychainGet(envVar)) {
                missing.push(envVar);
            }
        }
        if (missing.length > 0) {
            throw new Error(`Missing env vars: ${missing.join(", ")}`);
        }
    }
    /**
     * Start the server on stdio transport.
     */
    async start() {
        this.validate();
        const transport = new StdioServerTransport();
        await this.server.connect(transport);
        this.logger.info(`Started with ${this.server} on stdio`);
    }
}
