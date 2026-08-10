// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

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
export function compressStructured(text: string, toolName: string): string {
  // Try to parse as JSON for structured compression
  try {
    const data = JSON.parse(text);
    return JSON.stringify(compressJson(data, toolName), null, 0);
  } catch {
    // Not JSON — apply text-based compression
    return compressText(text, toolName);
  }
}

function compressJson(data: any, toolName: string): any {
  if (Array.isArray(data)) {
    return compressArray(data, toolName);
  }
  if (typeof data === "object" && data !== null) {
    return compressObject(data, toolName);
  }
  return data;
}

// Fields that are typically noise for the expensive LLM
const STRIP_FIELDS = new Set([
  "self", "expand", "iconUrl", "avatarUrl", "avatarUrls",
  "48x48", "32x32", "24x24", "16x16",
  "_links", "_expandable", "metadata",
  "created_at_timestamp", "updated_at_timestamp",
  "pagination", "startAt", "maxResults", "total",
]);

// Fields to truncate (keep first 200 chars)
const TRUNCATE_FIELDS = new Set([
  "description", "body", "content", "text", "renderedBody",
  "comment", "notes", "resolution_notes",
]);

function compressObject(obj: Record<string, any>, toolName: string): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    // Strip noise fields
    if (STRIP_FIELDS.has(key)) continue;

    // Truncate verbose text fields
    if (TRUNCATE_FIELDS.has(key) && typeof value === "string" && value.length > 200) {
      result[key] = value.slice(0, 200) + "…";
      continue;
    }

    // Recurse into nested objects/arrays
    if (Array.isArray(value)) {
      result[key] = compressArray(value, toolName);
    } else if (typeof value === "object" && value !== null) {
      result[key] = compressObject(value, toolName);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function compressArray(arr: any[], toolName: string): any[] {
  // For large arrays, keep first 10 + last 3 with a count note
  if (arr.length > 15) {
    const head = arr.slice(0, 10).map(item =>
      typeof item === "object" ? compressObject(item, toolName) : item
    );
    const tail = arr.slice(-3).map(item =>
      typeof item === "object" ? compressObject(item, toolName) : item
    );
    return [...head, `[...${arr.length - 13} more items...]`, ...tail];
  }
  return arr.map(item =>
    typeof item === "object" && item !== null ? compressObject(item, toolName) : item
  );
}

/**
 * Text-based compression for non-JSON responses (logs, diffs, etc.)
 */
function compressText(text: string, toolName: string): string {
  const lines = text.split("\n");

  // Logs: keep errors/warnings + context
  if (isLogOutput(toolName, text)) {
    return compressLogs(lines);
  }

  // Diffs: keep hunks, strip context lines
  if (isDiffOutput(toolName, text)) {
    return compressDiff(lines);
  }

  // Generic: keep first 3000 chars + last 1000
  if (text.length > 5000) {
    return text.slice(0, 3000) + `\n\n[...${text.length - 4000} chars omitted...]\n\n` + text.slice(-1000);
  }

  return text;
}

function isLogOutput(toolName: string, text: string): boolean {
  const logTools = ["k8s_get_pod_logs", "k8s_get_events", "search_logs", "git_log"];
  return logTools.includes(toolName) || /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text);
}

function isDiffOutput(toolName: string, text: string): boolean {
  const diffTools = ["git_diff", "gh_pr_diff"];
  return diffTools.includes(toolName) || text.startsWith("diff --git");
}

function compressLogs(lines: string[]): string {
  const important: string[] = [];
  const ERROR_PATTERN = /\b(error|fatal|panic|exception|fail|critical|warn|timeout|refused|denied)\b/i;

  for (let i = 0; i < lines.length; i++) {
    if (ERROR_PATTERN.test(lines[i])) {
      // Keep 1 line before for context
      if (i > 0 && !important.includes(lines[i - 1])) {
        important.push(lines[i - 1]);
      }
      important.push(lines[i]);
      // Keep 1 line after for context
      if (i < lines.length - 1) {
        important.push(lines[i + 1]);
        i++; // skip the next line (already added)
      }
    }
  }

  if (important.length === 0) {
    // No errors found — keep first 20 + last 10 lines
    if (lines.length > 40) {
      return [...lines.slice(0, 20), `[...${lines.length - 30} routine lines omitted...]`, ...lines.slice(-10)].join("\n");
    }
    return lines.join("\n");
  }

  const header = `[${lines.length} total log lines, ${important.length} relevant (errors/warnings)]`;
  return [header, ...important].join("\n");
}

function compressDiff(lines: string[]): string {
  const result: string[] = [];
  let contextCount = 0;
  const MAX_CONTEXT = 2; // Keep max 2 context lines around changes

  for (const line of lines) {
    // Always keep file headers and hunk headers
    if (line.startsWith("diff --git") || line.startsWith("---") ||
        line.startsWith("+++") || line.startsWith("@@")) {
      result.push(line);
      contextCount = 0;
      continue;
    }

    // Keep additions and deletions
    if (line.startsWith("+") || line.startsWith("-")) {
      result.push(line);
      contextCount = 0;
      continue;
    }

    // Context lines — keep only MAX_CONTEXT around changes
    contextCount++;
    if (contextCount <= MAX_CONTEXT) {
      result.push(line);
    } else if (contextCount === MAX_CONTEXT + 1) {
      result.push("[...]");
    }
  }

  return result.join("\n");
}

/**
 * Estimate token count from text (rough: 1 token ≈ 4 chars for English)
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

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

export function compress(text: string, toolName: string): CompressionResult {
  const compressed = compressStructured(text, toolName);
  const originalTokens = estimateTokens(text);
  const compressedTokens = estimateTokens(compressed);
  return {
    original: text,
    compressed,
    originalTokens,
    compressedTokens,
    savedTokens: originalTokens - compressedTokens,
    savedPercent: Math.round(((originalTokens - compressedTokens) / originalTokens) * 100),
  };
}
