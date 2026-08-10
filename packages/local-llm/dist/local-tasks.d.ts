/**
 * Local LLM Tasks — dev/git grunt work that doesn't need expensive reasoning.
 * Each function takes raw input and returns a polished result via Ollama.
 * These save money by handling repetitive formatting/generation locally.
 */
import type { OllamaClient } from "./ollama-client.js";
export interface LocalTaskResult {
    content: string;
    tokensUsed: number;
    durationMs: number;
}
export declare function generateCommitMessage(client: OllamaClient, diff: string): Promise<LocalTaskResult>;
export declare function generatePrDescription(client: OllamaClient, opts: {
    commits: string;
    diff?: string;
    branch?: string;
}): Promise<LocalTaskResult>;
export declare function summarizeDiff(client: OllamaClient, diff: string): Promise<LocalTaskResult>;
export declare function generateChangelog(client: OllamaClient, commits: string, version?: string): Promise<LocalTaskResult>;
export declare function generateCodeComments(client: OllamaClient, code: string, language?: string): Promise<LocalTaskResult>;
export declare function explainCode(client: OllamaClient, code: string): Promise<LocalTaskResult>;
export declare function suggestVariableNames(client: OllamaClient, context: string): Promise<LocalTaskResult>;
export declare function generateTestScaffold(client: OllamaClient, opts: {
    code: string;
    framework?: string;
    language?: string;
}): Promise<LocalTaskResult>;
export declare function generateTestCases(client: OllamaClient, functionSignature: string): Promise<LocalTaskResult>;
export declare function preReviewSummary(client: OllamaClient, diff: string): Promise<LocalTaskResult>;
export declare function identifyTodos(client: OllamaClient, code: string): Promise<LocalTaskResult>;
export declare function summarizeLogs(client: OllamaClient, logs: string): Promise<LocalTaskResult>;
export declare function summarizeSearchResults(client: OllamaClient, results: string, query?: string): Promise<LocalTaskResult>;
export declare function summarizeApiResponse(client: OllamaClient, response: string, context?: string): Promise<LocalTaskResult>;
export declare function generateIssueDescription(client: OllamaClient, opts: {
    title: string;
    context?: string;
    type?: string;
}): Promise<LocalTaskResult>;
export declare function categorizeIssues(client: OllamaClient, issues: string): Promise<LocalTaskResult>;
