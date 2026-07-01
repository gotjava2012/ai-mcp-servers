/**
 * Structured logger for MCP servers.
 * Writes to stderr (stdout is reserved for MCP protocol).
 */
export declare class Logger {
    private name;
    constructor(name: string);
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
    debug(msg: string): void;
}
