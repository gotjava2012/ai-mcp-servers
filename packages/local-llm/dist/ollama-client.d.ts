/**
 * Lightweight Ollama HTTP client — zero dependencies, uses native fetch.
 */
export interface OllamaConfig {
    baseUrl: string;
    model: string;
    timeoutMs: number;
}
export interface OllamaResponse {
    content: string;
    tokensUsed: number;
    durationMs: number;
}
export declare function createOllamaClient(config?: Partial<OllamaConfig>): {
    generate: (prompt: string, systemPrompt?: string) => Promise<OllamaResponse>;
    isAvailable: () => Promise<boolean>;
    config: OllamaConfig;
};
export type OllamaClient = ReturnType<typeof createOllamaClient>;
