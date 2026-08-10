// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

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

import { createOllamaClient, type OllamaClient, type OllamaConfig } from "./ollama-client.js";
import { classifyTask, type ClassifyOptions } from "./classifier.js";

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
  tokensSaved: number;     // estimated chars removed from expensive LLM context
  localErrors: number;
  avgLocalLatencyMs: number;
}

const DEFAULT_ROUTER_CONFIG: TokenRouterConfig = {
  enabled: true,
  ollama: {},
  minResponseSize: 2000,
  maxLocalInput: 16000,
  localTimeoutMs: 15000,
  verbose: false,
};

export function createTokenRouter(config: Partial<TokenRouterConfig> = {}) {
  const cfg: TokenRouterConfig = { ...DEFAULT_ROUTER_CONFIG, ...config };
  let client: OllamaClient | null = null;
  let available = false;

  const stats: TokenStats = {
    totalCalls: 0,
    localHandled: 0,
    tokensSaved: 0,
    localErrors: 0,
    avgLocalLatencyMs: 0,
  };

  // Initialize — check if Ollama is reachable
  async function init(): Promise<boolean> {
    if (!cfg.enabled) return false;
    client = createOllamaClient(cfg.ollama);
    available = await client.isAvailable();
    if (available) {
      process.stderr.write(`[token-router] Ollama connected (${client.config.model} @ ${client.config.baseUrl})\n`);
    } else {
      process.stderr.write(`[token-router] Ollama not available — all responses pass through to expensive LLM\n`);
    }
    return available;
  }

  /**
   * Process a tool response — either summarize locally or pass through.
   * Returns the (possibly compressed) response.
   */
  async function processResponse(
    toolName: string,
    result: any,
  ): Promise<any> {
    stats.totalCalls++;

    // Short-circuit if disabled or Ollama unavailable
    if (!cfg.enabled || !available || !client) return result;

    // Extract text content from MCP response
    const text = result?.content?.[0]?.text;
    if (!text || typeof text !== "string") return result;

    const classification = classifyTask({
      toolName,
      responseText: text,
      responseSize: text.length,
      isError: !!result.isError,
    } as ClassifyOptions);

    if (classification.type === "passthrough") return result;

    // Attempt local summarization
    try {
      const localResult = await client.generate(classification.localPrompt!);

      if (!localResult.content || localResult.content.length < 50) {
        // Local LLM returned garbage — fall through
        stats.localErrors++;
        return result;
      }

      // Success — replace the verbose response with the summary
      const originalSize = text.length;
      const summarySize = localResult.content.length;
      const saved = originalSize - summarySize;

      stats.localHandled++;
      stats.tokensSaved += Math.max(0, saved);
      stats.avgLocalLatencyMs = Math.round(
        (stats.avgLocalLatencyMs * (stats.localHandled - 1) + localResult.durationMs) / stats.localHandled
      );

      if (cfg.verbose) {
        process.stderr.write(
          `[token-router] ${toolName}: ${originalSize} → ${summarySize} chars ` +
          `(saved ~${Math.round(saved / 4)} tokens, ${localResult.durationMs}ms local)\n`
        );
      }

      return {
        ...result,
        content: [{
          type: "text",
          text: `${localResult.content}\n\n---\n_[Summarized locally: ${originalSize} → ${summarySize} chars, ~${Math.round(saved / 4)} tokens saved]_`,
        }],
      };
    } catch (err: any) {
      stats.localErrors++;
      if (cfg.verbose) {
        process.stderr.write(`[token-router] Local LLM error for ${toolName}: ${err.message}\n`);
      }
      // Graceful degradation — return original response
      return result;
    }
  }

  function getStats(): TokenStats {
    return { ...stats };
  }

  function isAvailable(): boolean {
    return available;
  }

  return { init, processResponse, getStats, isAvailable };
}

export type TokenRouter = ReturnType<typeof createTokenRouter>;
