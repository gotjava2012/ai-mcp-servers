// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

/**
 * Lightweight Ollama HTTP client — zero dependencies, uses native fetch.
 */

export interface OllamaConfig {
  baseUrl: string;  // e.g. http://localhost:11434
  model: string;    // e.g. qwen3:8b
  timeoutMs: number;
}

export interface OllamaResponse {
  content: string;
  tokensUsed: number;
  durationMs: number;
}

const DEFAULT_CONFIG: OllamaConfig = {
  baseUrl: "http://localhost:11434",
  model: "qwen3:8b",
  timeoutMs: 60000,
};

export function createOllamaClient(config: Partial<OllamaConfig> = {}) {
  const cfg: OllamaConfig = { ...DEFAULT_CONFIG, ...config };

  async function generate(prompt: string, systemPrompt?: string): Promise<OllamaResponse> {
    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), cfg.timeoutMs);

    try {
      const res = await fetch(`${cfg.baseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cfg.model,
          prompt: `/no_think\n${prompt}`,
          system: systemPrompt || "You are a concise assistant. Respond directly with only the answer, no preamble.",
          stream: false,
          options: {
            num_ctx: 8192,
            temperature: 0.1,  // low temp for deterministic grunt work
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Ollama returned ${res.status}: ${await res.text()}`);
      }

      const data = await res.json() as any;
      return {
        content: data.response?.trim() || "",
        tokensUsed: (data.prompt_eval_count || 0) + (data.eval_count || 0),
        durationMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${cfg.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  return { generate, isAvailable, config: cfg };
}

export type OllamaClient = ReturnType<typeof createOllamaClient>;
