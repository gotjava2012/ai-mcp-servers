import { z } from "zod";
import { CredentialConfig } from "./auth.js";
import { Logger } from "./logger.js";
export { z };
export interface ServerOptions {
    name: string;
    version?: string;
    credentials?: CredentialConfig;
    /** Environment variables required (checked at startup) */
    requiredEnv?: string[];
}
export interface ToolDef<T extends z.ZodRawShape> {
    name: string;
    description: string;
    schema: T;
    handler: (args: z.infer<z.ZodObject<T>>) => Promise<any>;
}
/**
 * Base class for all MCP servers in the ai-mcp-servers toolkit.
 * Handles startup validation, health, and transport setup.
 */
export declare class SlyMcpServer {
    protected server: any;
    protected logger: Logger;
    private options;
    constructor(options: ServerOptions);
    /**
     * Register a tool with typed schema and handler.
     */
    protected tool<T extends z.ZodRawShape>(def: ToolDef<T>): void;
    /**
     * Validate required environment and credentials before starting.
     */
    private validate;
    /**
     * Start the server on stdio transport.
     */
    start(): Promise<void>;
}
