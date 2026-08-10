/**
 * Token Router — sits in the gateway post-hook pipeline and decides whether
 * to compress/summarize tool responses locally before they go back to the
 * expensive LLM (Kiro).
 *
 * Token savings come from:
 * 1. Summarizing large API responses (Jira searches, pod logs, etc.)
 * 2. Extracting only relevant fields from verbose JSON
 * 3. Compressing repetitive list data into concise tables
 *
 * The expensive LLM still sees the semantic content, just in fewer tokens.
 */
import { type OllamaConfig } from "./ollama-client.js";
export interface TokenRouterConfig {
    enabled: boolean;
    ollama: Partial<OllamaConfig>;
    /** Skip summarization if response is under this many chars */
    minResponseSize: number;
    /** Max chars to send to local LLM at once */
    maxLocalInput: number;
    /** If local LLM takes longer than this, fall back to passthrough */
    localTimeoutMs: number;
    /** Log token savings stats */
    verbose: boolean;
}
export interface TokenStats {
    totalCalls: number;
    localHandled: number;
    tokensSaved: number;
    localErrors: number;
    avgLocalLatencyMs: number;
}
export declare function createTokenRouter(config?: Partial<TokenRouterConfig>): {
    init: () => Promise<boolean>;
    processResponse: (toolName: string, result: any) => Promise<any>;
    getStats: () => TokenStats;
    isAvailable: () => boolean;
};
export type TokenRouter = ReturnType<typeof createTokenRouter>;
