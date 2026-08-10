// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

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

// ─── Git Tasks ────────────────────────────────────────────────────────────────

export async function generateCommitMessage(client: OllamaClient, diff: string): Promise<LocalTaskResult> {
  const truncated = diff.slice(0, 12000);
  const res = await client.generate(
    `Generate a conventional commit message for this diff. Use format: type(scope): description\n\nTypes: feat, fix, refactor, docs, style, test, chore, perf\nKeep the subject under 72 chars. Add a body only if the change is complex.\n\nDIFF:\n${truncated}`,
    "You write concise, accurate git commit messages. Output ONLY the commit message, nothing else."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function generatePrDescription(client: OllamaClient, opts: {
  commits: string;
  diff?: string;
  branch?: string;
}): Promise<LocalTaskResult> {
  const diffSection = opts.diff ? `\nKEY CHANGES (diff summary):\n${opts.diff.slice(0, 8000)}` : "";
  const res = await client.generate(
    `Generate a pull request description for branch "${opts.branch || "feature"}".

COMMITS:
${opts.commits.slice(0, 4000)}
${diffSection}

Format:
## Summary
(1-3 sentences)

## Changes
- bullet points of what changed

## Testing
- what was tested / how to verify`,
    "You write clear, concise PR descriptions. Output ONLY the PR description markdown, nothing else."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function summarizeDiff(client: OllamaClient, diff: string): Promise<LocalTaskResult> {
  const truncated = diff.slice(0, 14000);
  const res = await client.generate(
    `Summarize this code diff concisely. List:
1. Files changed (with what changed in each)
2. Key additions/removals
3. Any breaking changes or risks

DIFF:
${truncated}`,
    "You summarize code diffs accurately and concisely. Focus on what matters."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function generateChangelog(client: OllamaClient, commits: string, version?: string): Promise<LocalTaskResult> {
  const res = await client.generate(
    `Generate a CHANGELOG entry from these commits.${version ? ` Version: ${version}` : ""}

Group by: Added, Changed, Fixed, Removed. Skip merge commits.
Use markdown format.

COMMITS:
${commits.slice(0, 6000)}`,
    "You write clear changelogs. Output ONLY the changelog markdown."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

// ─── Code Documentation Tasks ─────────────────────────────────────────────────

export async function generateCodeComments(client: OllamaClient, code: string, language?: string): Promise<LocalTaskResult> {
  const lang = language || "typescript";
  const res = await client.generate(
    `Add documentation comments to this ${lang} code. Add JSDoc/docstring comments to functions and classes.
Only output the commented code, don't change any logic.

CODE:
${code.slice(0, 10000)}`,
    `You add documentation comments to ${lang} code. Output ONLY the code with comments added. Do not change logic.`
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function explainCode(client: OllamaClient, code: string): Promise<LocalTaskResult> {
  const res = await client.generate(
    `Explain what this code does in plain language. Be concise but complete.

CODE:
${code.slice(0, 10000)}`,
    "You explain code clearly and concisely. No fluff."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function suggestVariableNames(client: OllamaClient, context: string): Promise<LocalTaskResult> {
  const res = await client.generate(
    `Suggest better variable/function names for the poorly-named identifiers in this code. Output as a table: current_name → suggested_name (reason).

CODE:
${context.slice(0, 6000)}`,
    "You suggest clear, descriptive variable names. Be practical, not pedantic."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

// ─── Testing Tasks ────────────────────────────────────────────────────────────

export async function generateTestScaffold(client: OllamaClient, opts: {
  code: string;
  framework?: string;
  language?: string;
}): Promise<LocalTaskResult> {
  const framework = opts.framework || "jest";
  const lang = opts.language || "typescript";
  const res = await client.generate(
    `Generate test scaffolding for this ${lang} code using ${framework}.
Create describe/it blocks with placeholder assertions for each function/method.
Include edge cases as TODO comments.

CODE:
${opts.code.slice(0, 8000)}`,
    `You generate ${framework} test scaffolding in ${lang}. Output ONLY the test code.`
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function generateTestCases(client: OllamaClient, functionSignature: string): Promise<LocalTaskResult> {
  const res = await client.generate(
    `List test cases for this function. For each case, give: name, input, expected output, and category (happy path / edge case / error case).

FUNCTION:
${functionSignature.slice(0, 3000)}`,
    "You identify thorough test cases. Be practical — cover real bugs, not trivial cases."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

// ─── Review / Analysis Tasks ──────────────────────────────────────────────────

export async function preReviewSummary(client: OllamaClient, diff: string): Promise<LocalTaskResult> {
  const truncated = diff.slice(0, 14000);
  const res = await client.generate(
    `Pre-review this diff. Identify:
1. What the change does (1-2 sentences)
2. Files modified and their role
3. Potential issues to look at (complexity, missing tests, security)
4. Questions a reviewer should ask

DIFF:
${truncated}`,
    "You are a senior code reviewer doing a first-pass triage. Be concise and actionable."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function identifyTodos(client: OllamaClient, code: string): Promise<LocalTaskResult> {
  const res = await client.generate(
    `Find all TODOs, FIXMEs, HACKs, and technical debt in this code.
For each, output: line reference, the comment, and severity (low/medium/high).

CODE:
${code.slice(0, 12000)}`,
    "You find technical debt markers in code. Be thorough."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

// ─── Summarization Tasks ──────────────────────────────────────────────────────

export async function summarizeLogs(client: OllamaClient, logs: string): Promise<LocalTaskResult> {
  const truncated = logs.slice(0, 14000);
  const res = await client.generate(
    `Summarize these logs. Focus on:
1. Errors and warnings (with timestamps)
2. Key state transitions
3. Any patterns (repeated failures, timeouts)
Omit routine info/debug noise.

LOGS:
${truncated}`,
    "You summarize logs concisely. Focus on what's actionable — errors, patterns, anomalies."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function summarizeSearchResults(client: OllamaClient, results: string, query?: string): Promise<LocalTaskResult> {
  const truncated = results.slice(0, 14000);
  const res = await client.generate(
    `Summarize these search results${query ? ` for query: "${query}"` : ""}.
Keep: IDs, titles, statuses, dates, assignees.
Remove: verbose descriptions, repeated boilerplate, metadata.
Output as a compact list.

RESULTS:
${truncated}`,
    "You compress search results into a compact, scannable format. Keep all key identifiers."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function summarizeApiResponse(client: OllamaClient, response: string, context?: string): Promise<LocalTaskResult> {
  const truncated = response.slice(0, 14000);
  const res = await client.generate(
    `Summarize this API response into its essential information.${context ? ` Context: ${context}` : ""}
Keep: IDs, names, statuses, counts, key values.
Remove: metadata, pagination info, verbose nested objects, null fields.

RESPONSE:
${truncated}`,
    "You extract the essential data from API responses. Be concise but preserve all actionable info."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

// ─── Issue/Ticket Tasks ───────────────────────────────────────────────────────

export async function generateIssueDescription(client: OllamaClient, opts: {
  title: string;
  context?: string;
  type?: string;
}): Promise<LocalTaskResult> {
  const type = opts.type || "story";
  const res = await client.generate(
    `Generate a Jira ${type} description for: "${opts.title}"
${opts.context ? `\nContext: ${opts.context}` : ""}

Include:
- Summary (what and why)
- Acceptance criteria (checkboxes)
- Technical notes (if applicable)

Keep it concise — no fluff.`,
    "You write clear, actionable Jira issue descriptions. Format with markdown."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}

export async function categorizeIssues(client: OllamaClient, issues: string): Promise<LocalTaskResult> {
  const res = await client.generate(
    `Categorize and prioritize these issues. Group by theme/component.
For each, suggest priority (P0-P3) and effort (S/M/L).

ISSUES:
${issues.slice(0, 8000)}`,
    "You triage issues efficiently. Be practical about priority and effort."
  );
  return { content: res.content, tokensUsed: res.tokensUsed, durationMs: res.durationMs };
}
