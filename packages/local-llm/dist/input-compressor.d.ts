/**
 * Input Compressor — pre-processes tool INPUTS to reduce tokens consumed by
 * the expensive LLM when it reads context.
 *
 * This is the INPUT side of token saving (vs token-router.ts which handles OUTPUT).
 *
 * When a tool returns a large response and that response will be consumed by
 * the expensive LLM as context for its next action, we compress it first.
 *
 * Strategy:
 * - Strip noise (timestamps, UUIDs, metadata) from structured outputs
 * - Deduplicate repetitive entries in lists
 * - Truncate verbose fields (descriptions, bodies) to first N chars
 * - For logs: keep only errors/warnings + first/last N lines
 */
/**
 * Rule-based compression (no LLM needed) — fast, deterministic.
 * These run BEFORE the local LLM summarizer for maximum savings.
 */
export declare function compressStructured(text: string, toolName: string): string;
/**
 * Estimate token count from text (rough: 1 token ≈ 4 chars for English)
 */
export declare function estimateTokens(text: string): number;
/**
 * Report how much was saved
 */
export interface CompressionResult {
    original: string;
    compressed: string;
    originalTokens: number;
    compressedTokens: number;
    savedTokens: number;
    savedPercent: number;
}
export declare function compress(text: string, toolName: string): CompressionResult;
