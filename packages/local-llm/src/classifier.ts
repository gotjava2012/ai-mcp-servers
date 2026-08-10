// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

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
  localPrompt?: string;  // Prompt to send to local LLM if type != passthrough
}

// Tool responses that are typically large and benefit from summarization
const SUMMARIZABLE_TOOLS = new Set([
  "jira_search", "jira_get_issue",
  "confluence_search", "confluence_get_page",
  "snow_search", "snow_search_changes", "snow_search_cmdb",
  "gh_pr_list", "gh_issue_list", "gh_pr_diff", "gh_actions_list",
  "git_log", "git_diff", "git_blame",
  "list_entities", "list_problems", "list_events",
  "k8s_get_pods", "k8s_get_events", "k8s_get_pod_logs",
  "kafka_consume", "kafka_search_messages",
  "find_events", "list_deployments",
  "get_findings", "get_sast_findings", "get_sca_findings",
]);

// Tools where the response is typically small and precise — never summarize
const PASSTHROUGH_TOOLS = new Set([
  "check_connection", "get_bearer_token",
  "jira_create_issue", "jira_transition", "jira_assign",
  "snow_create_incident", "snow_resolve_incident",
  "git_commit", "git_push", "git_checkout",
  "k8s_apply_yaml", "k8s_delete_resource", "k8s_scale_deployment",
  "helm_install", "helm_upgrade", "helm_rollback",
]);

// Response size threshold (characters) — below this, don't bother summarizing
const MIN_SUMMARIZE_SIZE = 2000;

// Maximum size we send to local LLM (avoid overwhelming it)
const MAX_LOCAL_INPUT = 16000;

export interface ClassifyOptions {
  toolName: string;
  responseText: string;
  responseSize: number;
  isError: boolean;
}

export function classifyTask(opts: ClassifyOptions): ClassificationResult {
  const { toolName, responseText, responseSize, isError } = opts;

  // Never mess with errors — pass through to expensive LLM for reasoning
  if (isError) {
    return { type: "passthrough", reason: "error response needs reasoning" };
  }

  // Small responses don't need summarization
  if (responseSize < MIN_SUMMARIZE_SIZE) {
    return { type: "passthrough", reason: "response too small to benefit from summarization" };
  }

  // Explicit passthrough tools
  if (PASSTHROUGH_TOOLS.has(toolName)) {
    return { type: "passthrough", reason: "write operation — exact response needed" };
  }

  // Large responses from summarizable tools
  if (SUMMARIZABLE_TOOLS.has(toolName) && responseSize > MIN_SUMMARIZE_SIZE) {
    const truncated = responseText.slice(0, MAX_LOCAL_INPUT);
    return {
      type: "summarize",
      reason: `response is ${responseSize} chars from ${toolName} — summarizing locally`,
      localPrompt: buildSummarizePrompt(toolName, truncated),
    };
  }

  // Generic large response from any tool
  if (responseSize > 5000) {
    const truncated = responseText.slice(0, MAX_LOCAL_INPUT);
    return {
      type: "summarize",
      reason: `large response (${responseSize} chars) — summarizing to save tokens`,
      localPrompt: buildSummarizePrompt(toolName, truncated),
    };
  }

  return { type: "passthrough", reason: "no optimization applicable" };
}

function buildSummarizePrompt(toolName: string, data: string): string {
  return `Summarize this ${toolName} API response into a concise, structured format.
Keep all IDs, names, statuses, and key values. Remove redundant metadata and verbose descriptions.
If it's a list, preserve count and key items. Output as compact text, not JSON.

DATA:
${data}`;
}
