/**
 * Task Classification — determines whether work can be offloaded to the local LLM.
 *
 * Philosophy: The local LLM handles "grunt work" that doesn't need expensive reasoning:
 * - Summarizing/formatting tool output (reduce tokens sent back to expensive LLM)
 * - Extracting specific fields from large JSON responses
 * - Generating boilerplate from templates
 * - Simple data transformations
 *
 * The expensive LLM (Kiro) handles:
 * - Multi-step reasoning and planning
 * - Complex code generation
 * - Security/architecture decisions
 * - Anything where being wrong has consequences
 */
export type TaskType = "summarize" | "extract" | "format" | "passthrough";
export interface ClassificationResult {
    type: TaskType;
    reason: string;
    localPrompt?: string;
}
export interface ClassifyOptions {
    toolName: string;
    responseText: string;
    responseSize: number;
    isError: boolean;
}
export declare function classifyTask(opts: ClassifyOptions): ClassificationResult;
