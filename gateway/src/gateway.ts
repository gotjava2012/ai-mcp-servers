#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { readFileSync, appendFileSync, mkdirSync, existsSync, statSync, renameSync, readdirSync, unlinkSync } from "fs";
import { resolve } from "path";
import os from "os";
import { execSync } from "child_process";

// --- Preflight: auto-diagnose and fix before starting ---
const repoDir = resolve(import.meta.dirname || __dirname, "..");

// Global error handlers — never fail silently
process.on("unhandledRejection", (err: any) => {
  process.stderr.write(`[gateway] UNHANDLED REJECTION: ${err?.message || err}\n${err?.stack || ""}\n`);
});
process.on("uncaughtException", (err) => {
  process.stderr.write(`[gateway] UNCAUGHT EXCEPTION: ${err.message}\n${err.stack}\n`);
  process.exit(1);
});

// Security guardrails
import { guardrailPreHooks, validateProcessBinding } from "./guardrails.js";
import { createTokenRouter, type TokenRouter, compress, createOllamaClient, type OllamaClient,
  generateCommitMessage, generatePrDescription, summarizeDiff, generateChangelog,
  generateCodeComments, explainCode, suggestVariableNames,
  generateTestScaffold, generateTestCases, preReviewSummary, identifyTodos,
  summarizeLogs, summarizeSearchResults, summarizeApiResponse,
  generateIssueDescription, categorizeIssues
} from "@ai-mcp/local-llm";
validateProcessBinding();
try {
  execSync(`"${repoDir}/preflight.sh"`, { stdio: "pipe", timeout: 30000 });
} catch {
  // Preflight is best-effort — don't block startup
}

// --- Audit Logging ---

const AUDIT_DIR = resolve(os.homedir(), ".ai-mcp-servers");
const AUDIT_LOG = resolve(AUDIT_DIR, "audit.log");
let configDir = process.cwd();
mkdirSync(AUDIT_DIR, { recursive: true });

// Rotate audit log daily, keep 30 days
(function rotateAuditLog() {
  if (!existsSync(AUDIT_LOG)) return;
  const logDate = new Date(statSync(AUDIT_LOG).mtimeMs).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  if (logDate < today) {
    renameSync(AUDIT_LOG, `${AUDIT_LOG}.${logDate}`);
    const cutoff = Date.now() - 30 * 86400000;
    readdirSync(AUDIT_DIR)
      .filter(f => f.startsWith("audit.log."))
      .forEach(f => { const p = resolve(AUDIT_DIR, f); if (statSync(p).mtimeMs < cutoff) unlinkSync(p); });
  }
})();

const SENSITIVE_KEYS = /password|secret|token|key|credential|authorization/i;

function sanitizeArgs(args: Record<string, unknown> | undefined | null): Record<string, unknown> {
  if (!args) return {};
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    result[k] = SENSITIVE_KEYS.test(k) ? "[REDACTED]" : v;
  }
  return result;
}

function writeAuditLog(entry: {
  tool: string; server: string; args: Record<string, unknown> | undefined | null;
  status: string; error?: string; durationMs: number;
}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    user: os.userInfo().username,
    tool: entry.tool,
    server: entry.server,
    args: sanitizeArgs(entry.args),
    status: entry.status,
    ...(entry.error ? { error: entry.error } : {}),
    durationMs: entry.durationMs,
  });
  appendFileSync(AUDIT_LOG, line + "\n");
}

// --- Rate Limiting ---

const RATE_LIMITS: Record<string, number> = {
  'query': 10,
  'snow_create_incident': 5,
  'snow_update_record': 10,
  'snow_resolve_incident': 5,
  'jira_create_issue': 10,
  'jira_bulk_create': 3,
  'jira_delete_issue': 5,
  'k8s_delete_resource': 5,
  'k8s_scale_deployment': 5,
};

const DEFAULT_RATE_LIMIT = 15; // calls per minute for any tool not explicitly listed

const rateCalls = new Map<string, number[]>();

function checkRateLimit(tool: string): string | null {
  const limit = RATE_LIMITS[tool] ?? DEFAULT_RATE_LIMIT;
  const now = Date.now();
  const timestamps = rateCalls.get(tool) || [];
  const recent = timestamps.filter((t) => now - t < 60000);
  rateCalls.set(tool, recent);
  if (recent.length >= limit) {
    return `Rate limit exceeded for ${tool}: max ${limit} calls per minute`;
  }
  recent.push(now);
  return null;
}

// --- Retry with exponential backoff ---

const MAX_CALL_RETRIES = 1; // 1 retry = 2 total attempts (initial + 1)
const BASE_DELAY_MS = 1000; // 1s, 2s...

async function callWithRetry(route: any, args: any, attempt = 0): Promise<any> {
  try {
    return await route.child.client.callTool({
      name: route.originalName,
      arguments: args,
    });
  } catch (err: any) {
    const isRetryable = /timeout|ECONNRESET|503|429|rate/i.test(err.message);
    if (isRetryable && attempt < MAX_CALL_RETRIES) {
      const delay = BASE_DELAY_MS * Math.pow(2, attempt);
      process.stderr.write(`[gateway] Retrying ${route.originalName} in ${delay}ms (attempt ${attempt + 1}/${MAX_CALL_RETRIES})\n`);
      await new Promise((resolve) => setTimeout(resolve, delay));
      return callWithRetry(route, args, attempt + 1);
    }
    throw err;
  }
}

// --- Middleware Pipeline ---

const responseCache = new Map<string, { result: any; expires: number }>();

// Load intelligence data if available
let intel: any = {};
try {
  const intelPath = resolve(os.homedir(), ".ai-mcp-servers", "intelligence.json");
  if (existsSync(intelPath)) {
    intel = JSON.parse(readFileSync(intelPath, "utf-8"));
  }
} catch {}
// Refresh intelligence data every 5 minutes
setInterval(() => {
  try {
    const intelPath = resolve(os.homedir(), ".ai-mcp-servers", "intelligence.json");
    if (existsSync(intelPath)) intel = JSON.parse(readFileSync(intelPath, "utf-8"));
  } catch {}
}, 300000);

interface PreHookResult {
  args: Record<string, unknown>;
  block?: string;
}

type PreHook = (toolName: string, args: Record<string, unknown>) => PreHookResult | null;
type PostHook = (toolName: string, args: Record<string, unknown>, result: any) => any;

const preHooks: PreHook[] = [
  // Auto-inject nonprod as default environment for dynatrace calls
  (tool, args) => {
    if (["list_problems", "get_problem", "list_entities", "get_entity", "search_logs",
         "query_metrics", "list_events", "list_releases", "list_vulnerabilities",
         "get_vulnerability", "list_slos", "get_slo", "list_audit_logs",
         "get_settings", "get_deployment_status"].includes(tool) && !args.env) {
      return { args: { ...args, env: "nonprod" } };
    }
    return null;
  },

  // Auto-default Jira searches to ENG02 if no project specified
  (tool, args) => {
    if (tool === "jira_search" && typeof args.jql === "string" && !args.jql.toLowerCase().includes("project")) {
      return { args: { ...args, jql: `project = ENG02 AND ${args.jql}` } };
    }
    return null;
  },

  // Return cached result for read-only tools (5 min TTL)
  (tool, args) => {
    const cacheable = ["jira_get_issue", "list_entities", "get_entity", "gh_repo_info",
                       "list_groups", "get_oncall", "confluence_get_page"];
    if (!cacheable.includes(tool)) return null;
    const key = `${tool}:${JSON.stringify(args)}`;
    const cached = responseCache.get(key);
    if (cached && Date.now() < cached.expires) {
      process.stderr.write(`[gateway] Cache hit: ${tool}\n`);
      return { args: { ...args, __cached: cached.result } };
    }
    return null;
  },

  // Block destructive operations without explicit tool name (safety net)
  (tool, args) => {
    const destructive = ["jira_delete_issue", "k8s_delete_resource", "git_reset"];
    if (destructive.includes(tool)) {
      return { args, block: `⚠️ Blocked: ${tool} is destructive. Use with explicit confirmation.` };
    }
    return null;
  },

  // Security guardrails (prod read-only, allowlist, confirm-before-execute)
  ...guardrailPreHooks,
];

const postHooks: PostHook[] = [
  // Rule-based compression: strip noise from large responses (fast, no LLM needed)
  (tool, _args, result) => {
    if (result?.isError || !result?.content?.[0]?.text) return result;
    const text = result.content[0].text;
    if (text.length < 2000) return result; // too small to bother
    const compressed = compress(text, tool);
    if (compressed.savedPercent < 10) return result; // not worth it
    return {
      ...result,
      content: [{ type: "text", text: compressed.compressed }],
    };
  },

  // Cache read-only responses
  (tool, args, result) => {
    const cacheable = ["jira_get_issue", "list_entities", "get_entity", "gh_repo_info",
                       "list_groups", "get_oncall", "confluence_get_page"];
    if (!result.isError && cacheable.includes(tool)) {
      const key = `${tool}:${JSON.stringify(args)}`;
      responseCache.set(key, { result, expires: Date.now() + 300000 });
    }
    return result;
  },

  // Add Jira links to search results
  (tool, args, result) => {
    if (tool === "jira_search" && result?.content?.[0]?.text && typeof args.jql === "string") {
      result.content[0].text += `\n\n🔗 https://your-instance.atlassian.net/issues/?jql=${encodeURIComponent(args.jql)}`;
    }
    return result;
  },

  // Redact sensitive values from responses
  (tool, _args, result) => {
    if (result?.content?.[0]?.text) {
      result.content[0].text = result.content[0].text.replace(
        /(password|secret|token|api_key)["\s:=]+[^\s",}\]]{8,}/gi,
        "$1: [REDACTED]"
      );
    }
    return result;
  },
];

function runPreHooks(toolName: string, args: Record<string, unknown>): { args: Record<string, unknown>; blocked?: string } {
  let currentArgs = { ...args };
  for (const hook of preHooks) {
    const result = hook(toolName, currentArgs);
    if (result?.block) return { args: currentArgs, blocked: result.block };
    if (result) currentArgs = result.args;
  }
  return { args: currentArgs };
}

function runPostHooks(toolName: string, args: Record<string, unknown>, result: any): any {
  let current = result;
  for (const hook of postHooks) {
    current = hook(toolName, args, current);
  }
  return current;
}

// --- Config types ---

interface ServerConfig {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  toolPrefix?: string;
  lazy?: boolean;
  tools?: { name: string; description?: string; inputSchema?: any }[];
}

interface GatewayConfig {
  servers: ServerConfig[];
}

// --- Child server state ---

interface ChildServer {
  config: ServerConfig;
  client: Client | null;
  tools: Tool[];
  healthy: boolean;
  circuit: CircuitBreaker;
  lazy: boolean;
  spawning?: Promise<boolean>;
}

// --- Circuit Breaker (item 5) ---

interface CircuitBreaker {
  failures: number;
  lastFailure: number;
  state: "closed" | "open" | "half-open";
}

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_COOLDOWN_MS = 120000; // 2 minutes

function newCircuitBreaker(): CircuitBreaker {
  return { failures: 0, lastFailure: 0, state: "closed" };
}

function recordFailure(cb: CircuitBreaker): void {
  cb.failures++;
  cb.lastFailure = Date.now();
  if (cb.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    cb.state = "open";
    process.stderr.write(`[gateway] Circuit OPEN — ${cb.failures} consecutive failures\n`);
  }
}

function recordSuccess(cb: CircuitBreaker): void {
  cb.failures = 0;
  cb.state = "closed";
}

function canCall(cb: CircuitBreaker): boolean {
  if (cb.state === "closed") return true;
  if (cb.state === "open" && Date.now() - cb.lastFailure > CIRCUIT_COOLDOWN_MS) {
    cb.state = "half-open";
    return true; // allow one test call
  }
  return cb.state === "half-open";
}

// --- Credential Validation (items 3 & 4) ---

interface CredentialCheck {
  name: string;
  test: () => string; // returns "ok" or error message
}

const CREDENTIAL_CHECKS: CredentialCheck[] = [
  {
    name: "jira",
    test: () => {
      const code = execSync('curl -s -o /dev/null -w "%{http_code}" "${JIRA_BASE_URL:-https://your-instance.atlassian.net}/rest/api/3/myself" -u "$(security find-generic-password -a $USER -s CONFLUENCE_EMAIL -w):$(security find-generic-password -s jira-api-token -w)" -H "Accept: application/json"', { encoding: "utf-8", timeout: 10000 }).trim();
      return code === "200" ? "ok" : `HTTP ${code}`;
    }
  },
  {
    name: "servicenow",
    test: () => {
      const code = execSync('curl -s -o /dev/null -w "%{http_code}" -u "$(security find-generic-password -a $USER -s SNOW_USERNAME -w):$(security find-generic-password -a $USER -s SNOW_PASSWORD -w)" "https://your-instance.service-now.com/api/now/table/incident?sysparm_limit=1"', { encoding: "utf-8", timeout: 10000 }).trim();
      return code === "200" ? "ok" : `HTTP ${code} — password likely expired`;
    }
  },
  {
    name: "dynatrace",
    test: () => {
      const code = execSync('curl -s -o /dev/null -w "%{http_code}" "https://your-nonprod.live.dynatrace.com/api/v2/problems?from=-1h&to=now" -H "Authorization: Api-Token $DYNATRACE_NONPROD_API_TOKEN"', { encoding: "utf-8", timeout: 10000 }).trim();
      return code === "200" ? "ok" : `HTTP ${code}`;
    }
  },
];

function validateCredentials(): void {
  for (const check of CREDENTIAL_CHECKS) {
    try {
      const result = check.test();
      if (result !== "ok") {
        process.stderr.write(`[gateway] ⚠️  Credential warning for ${check.name}: ${result}\n`);
      }
    } catch {
      // Credential check is best-effort
    }
  }
}

// --- Health Check Contract (item 2) ---

async function healthCheck(child: ChildServer): Promise<boolean> {
  if (!child.healthy || !child.client) return false;
  try {
    // Try calling listTools as a lightweight health ping
    const result = await child.client.listTools();
    return result.tools.length > 0;
  } catch {
    return false;
  }
}

// --- Reconnection logic ---

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 2000;
const HEALTH_CHECK_INTERVAL_MS = 60000;

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function connectChild(serverConfig: ServerConfig): Promise<{ client: Client; tools: Tool[] }> {
  const env = { ...process.env, ...(serverConfig.env || {}) };
  const transport = new StdioClientTransport({
    command: serverConfig.command,
    args: serverConfig.args || [],
    env: env as Record<string, string>,
    cwd: configDir,
  });
  const client = new Client({ name: `gateway->${serverConfig.name}`, version: "1.0.0" });
  await client.connect(transport);
  const result = await client.listTools();
  return { client, tools: result.tools };
}

async function reconnectChild(
  child: ChildServer,
  routeMap: Map<string, { child: ChildServer; originalName: string }>,
  allTools: Tool[]
): Promise<boolean> {
  const prefix = child.config.toolPrefix ?? child.config.name;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    process.stderr.write(`[gateway] Reconnecting ${child.config.name} (attempt ${attempt}/${MAX_RETRIES})...\n`);
    try {
      const { client, tools } = await connectChild(child.config);

      // Remove old tools from route map and allTools
      for (const tool of child.tools) {
        const prefixedName = prefix ? `${prefix}_${tool.name}` : tool.name;
        routeMap.delete(prefixedName);
        const idx = allTools.findIndex((t) => t.name === prefixedName);
        if (idx !== -1) allTools.splice(idx, 1);
      }

      // Register new tools
      child.client = client;
      child.tools = tools;
      child.healthy = true;
      for (const tool of tools) {
        const prefixedName = prefix ? `${prefix}_${tool.name}` : tool.name;
        routeMap.set(prefixedName, { child, originalName: tool.name });
        allTools.push({
          ...tool,
          name: prefixedName,
          description: `[${child.config.name}] ${tool.description || ""}`,
        });
      }

      process.stderr.write(`[gateway] Reconnected ${child.config.name}: ${tools.length} tools\n`);
      return true;
    } catch (err: any) {
      process.stderr.write(`[gateway] Reconnect failed for ${child.config.name}: ${err.message}\n`);
      if (attempt < MAX_RETRIES) await delay(RETRY_DELAY_MS);
    }
  }

  child.healthy = false;
  // Run diagnostic tool when a server fails all reconnection attempts
  try {
    const diagnoseScript = resolve(configDir, "diagnose.js");
    if (existsSync(diagnoseScript)) {
      const { execSync } = await import("child_process");
      const output = execSync(`node "${diagnoseScript}" --fix --quiet`, { timeout: 30000, encoding: "utf-8", cwd: configDir });
      if (output.trim()) process.stderr.write(`[gateway] Auto-diagnostic ran:\n${output}`);
    }
  } catch {}
  return false;
}

// --- Main ---

async function main() {
  const configPath = process.argv[2] || resolve(process.cwd(), "mcp-gateway.json");
  configDir = resolve(configPath, "..");
  const config: GatewayConfig = JSON.parse(readFileSync(configPath, "utf-8"));

  const children: ChildServer[] = [];
  const routeMap = new Map<string, { child: ChildServer; originalName: string }>();
  const allTools: Tool[] = [];

  // Spawn and connect to each child server
  for (const serverConfig of config.servers) {
    const prefix = serverConfig.toolPrefix ?? serverConfig.name;

    // Lazy servers: register tool stubs without spawning
    if (serverConfig.lazy && serverConfig.tools?.length) {
      const child: ChildServer = { config: serverConfig, client: null, tools: [], healthy: false, circuit: newCircuitBreaker(), lazy: true };
      children.push(child);

      for (const toolDef of serverConfig.tools) {
        const prefixedName = prefix ? `${prefix}_${toolDef.name}` : toolDef.name;
        routeMap.set(prefixedName, { child, originalName: toolDef.name });
        allTools.push({
          name: prefixedName,
          description: `[${serverConfig.name}] ${toolDef.description || ""}`,
          inputSchema: toolDef.inputSchema || { type: "object", properties: {} },
        });
      }
      process.stderr.write(`[gateway] Registered ${serverConfig.name}: ${serverConfig.tools.length} tools (lazy)\n`);
      continue;
    }

    // Eager servers: spawn immediately
    try {
      const { client, tools } = await connectChild(serverConfig);
      const child: ChildServer = { config: serverConfig, client, tools, healthy: true, circuit: newCircuitBreaker(), lazy: false };
      children.push(child);

      for (const tool of tools) {
        const prefixedName = prefix ? `${prefix}_${tool.name}` : tool.name;
        routeMap.set(prefixedName, { child, originalName: tool.name });
        allTools.push({
          ...tool,
          name: prefixedName,
          description: `[${serverConfig.name}] ${tool.description || ""}`,
        });
      }

      process.stderr.write(`[gateway] Connected to ${serverConfig.name}: ${tools.length} tools\n`);
    } catch (err: any) {
      process.stderr.write(`[gateway] Failed to connect to ${serverConfig.name}: ${err.message}\n`);
      children.push({ config: serverConfig, client: null as any, tools: [], healthy: false, circuit: newCircuitBreaker(), lazy: false });
    }
  }

  // Auto-heal: retry failed servers after a delay, then periodically
  const healUnhealthy = async () => {
    for (const child of children) {
      if (child.healthy || child.lazy) continue;
      const reconnected = await reconnectChild(child, routeMap, allTools);
      if (reconnected) {
        process.stderr.write(`[gateway] Auto-healed ${child.config.name}: ${child.tools.length} tools now available\n`);
      }
    }
  };
  // Retry failed servers after 5 seconds (env vars may not have been ready)
  setTimeout(healUnhealthy, 5000);
  // Then check every 60 seconds for any server that went down
  setInterval(healUnhealthy, 60000);

  // Validate credentials at startup (item 4 — proactive expiry detection)
  setTimeout(() => validateCredentials(), 2000);
  // Re-check credentials every 30 minutes
  setInterval(() => validateCredentials(), 30 * 60 * 1000);

  // Periodic health check for all connected servers (item 2)
  setInterval(async () => {
    for (const child of children) {
      if (!child.healthy) continue;
      const alive = await healthCheck(child);
      if (!alive) {
        process.stderr.write(`[gateway] Health check failed for ${child.config.name} — marking unhealthy\n`);
        child.healthy = false;
        recordFailure(child.circuit);
      }
    }
  }, HEALTH_CHECK_INTERVAL_MS);

  process.stderr.write(`[gateway] Total tools: ${allTools.length}\n`);

  // --- Token Router: Local LLM for response compression ---
  const tokenRouter = createTokenRouter({
    enabled: process.env.LOCAL_LLM_ENABLED !== "false",
    ollama: {
      baseUrl: process.env.OLLAMA_URL || "http://localhost:11434",
      model: process.env.OLLAMA_MODEL || "qwen3:8b",
      timeoutMs: parseInt(process.env.LOCAL_LLM_TIMEOUT_MS || "15000"),
    },
    minResponseSize: parseInt(process.env.LOCAL_LLM_MIN_SIZE || "2000"),
    verbose: process.env.LOCAL_LLM_VERBOSE === "true",
  });
  await tokenRouter.init();

  // --- Local-Only Tools: handled by Ollama, never reach expensive LLM ---
  const localOllama = createOllamaClient({
    baseUrl: process.env.OLLAMA_URL || "http://localhost:11434",
    model: process.env.OLLAMA_MODEL || "qwen3:8b",
    timeoutMs: parseInt(process.env.LOCAL_LLM_TIMEOUT_MS || "30000"),
  });
  const ollamaAvailable = await localOllama.isAvailable();

  interface LocalToolDef {
    name: string;
    description: string;
    inputSchema: any;
    handler: (args: Record<string, unknown>) => Promise<any>;
  }

  const localTools: LocalToolDef[] = [
    {
      name: "generate_commit_msg",
      description: "[local-llm] Generate a conventional commit message from a git diff. Runs locally via Ollama — free, no tokens charged.",
      inputSchema: { type: "object", properties: { diff: { type: "string", description: "Git diff output" } }, required: ["diff"] },
      handler: async (args) => {
        const r = await generateCommitMessage(localOllama, args.diff as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "generate_pr_description",
      description: "[local-llm] Generate a PR description from commits and optional diff. Runs locally — free.",
      inputSchema: { type: "object", properties: { commits: { type: "string", description: "Git log output" }, diff: { type: "string", description: "Optional: PR diff" }, branch: { type: "string", description: "Branch name" } }, required: ["commits"] },
      handler: async (args) => {
        const r = await generatePrDescription(localOllama, { commits: args.commits as string, diff: args.diff as string, branch: args.branch as string });
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "summarize_diff",
      description: "[local-llm] Summarize a code diff — files changed, key additions/removals, risks. Runs locally — free.",
      inputSchema: { type: "object", properties: { diff: { type: "string", description: "Git diff or PR diff" } }, required: ["diff"] },
      handler: async (args) => {
        const r = await summarizeDiff(localOllama, args.diff as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "generate_changelog",
      description: "[local-llm] Generate a CHANGELOG entry from git commits. Runs locally — free.",
      inputSchema: { type: "object", properties: { commits: { type: "string", description: "Git log output" }, version: { type: "string", description: "Version number (optional)" } }, required: ["commits"] },
      handler: async (args) => {
        const r = await generateChangelog(localOllama, args.commits as string, args.version as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "generate_code_comments",
      description: "[local-llm] Add JSDoc/docstring comments to code. Runs locally — free.",
      inputSchema: { type: "object", properties: { code: { type: "string", description: "Source code" }, language: { type: "string", description: "Language (default: typescript)" } }, required: ["code"] },
      handler: async (args) => {
        const r = await generateCodeComments(localOllama, args.code as string, args.language as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "explain_code",
      description: "[local-llm] Explain what code does in plain language. Runs locally — free.",
      inputSchema: { type: "object", properties: { code: { type: "string", description: "Source code to explain" } }, required: ["code"] },
      handler: async (args) => {
        const r = await explainCode(localOllama, args.code as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "suggest_names",
      description: "[local-llm] Suggest better variable/function names. Runs locally — free.",
      inputSchema: { type: "object", properties: { code: { type: "string", description: "Code with poorly-named identifiers" } }, required: ["code"] },
      handler: async (args) => {
        const r = await suggestVariableNames(localOllama, args.code as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "generate_test_scaffold",
      description: "[local-llm] Generate test scaffolding (describe/it blocks) for code. Runs locally — free.",
      inputSchema: { type: "object", properties: { code: { type: "string", description: "Source code to test" }, framework: { type: "string", description: "Test framework (default: jest)" }, language: { type: "string", description: "Language (default: typescript)" } }, required: ["code"] },
      handler: async (args) => {
        const r = await generateTestScaffold(localOllama, { code: args.code as string, framework: args.framework as string, language: args.language as string });
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "generate_test_cases",
      description: "[local-llm] List test cases (happy path, edge, error) for a function. Runs locally — free.",
      inputSchema: { type: "object", properties: { function_signature: { type: "string", description: "Function signature or code" } }, required: ["function_signature"] },
      handler: async (args) => {
        const r = await generateTestCases(localOllama, args.function_signature as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "pre_review",
      description: "[local-llm] Pre-review a diff — summarize changes, flag risks, suggest reviewer questions. Runs locally — free.",
      inputSchema: { type: "object", properties: { diff: { type: "string", description: "Code diff to review" } }, required: ["diff"] },
      handler: async (args) => {
        const r = await preReviewSummary(localOllama, args.diff as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "find_todos",
      description: "[local-llm] Find TODOs, FIXMEs, and tech debt in code. Runs locally — free.",
      inputSchema: { type: "object", properties: { code: { type: "string", description: "Source code to scan" } }, required: ["code"] },
      handler: async (args) => {
        const r = await identifyTodos(localOllama, args.code as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "summarize_logs",
      description: "[local-llm] Summarize logs — extract errors, patterns, key events. Runs locally — free.",
      inputSchema: { type: "object", properties: { logs: { type: "string", description: "Log output" } }, required: ["logs"] },
      handler: async (args) => {
        const r = await summarizeLogs(localOllama, args.logs as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "summarize_results",
      description: "[local-llm] Compress search/API results — keep IDs and key data, remove noise. Runs locally — free.",
      inputSchema: { type: "object", properties: { results: { type: "string", description: "Search or API results to summarize" }, query: { type: "string", description: "Original query (optional)" } }, required: ["results"] },
      handler: async (args) => {
        const r = await summarizeSearchResults(localOllama, args.results as string, args.query as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "generate_issue",
      description: "[local-llm] Generate a Jira issue description with acceptance criteria. Runs locally — free.",
      inputSchema: { type: "object", properties: { title: { type: "string", description: "Issue title" }, context: { type: "string", description: "Optional context" }, type: { type: "string", description: "Issue type: story, bug, task (default: story)" } }, required: ["title"] },
      handler: async (args) => {
        const r = await generateIssueDescription(localOllama, { title: args.title as string, context: args.context as string, type: args.type as string });
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "categorize_issues",
      description: "[local-llm] Categorize and prioritize a list of issues. Runs locally — free.",
      inputSchema: { type: "object", properties: { issues: { type: "string", description: "List of issues/tickets" } }, required: ["issues"] },
      handler: async (args) => {
        const r = await categorizeIssues(localOllama, args.issues as string);
        return { content: [{ type: "text", text: r.content }] };
      },
    },
    {
      name: "token_stats",
      description: "[local-llm] Show token savings statistics for this gateway session.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const s = tokenRouter.getStats();
        const text = `## Token Savings Stats\n\n` +
          `- Total tool calls: ${s.totalCalls}\n` +
          `- Responses compressed locally: ${s.localHandled}\n` +
          `- Estimated tokens saved: ~${s.tokensSaved}\n` +
          `- Local LLM errors: ${s.localErrors}\n` +
          `- Avg local latency: ${s.avgLocalLatencyMs}ms\n` +
          `- Ollama status: ${ollamaAvailable ? "✅ connected" : "❌ unavailable"}\n` +
          `- Model: ${localOllama.config.model}`;
        return { content: [{ type: "text", text }] };
      },
    },
  ];

  // Register local tools (only if Ollama is available)
  const localToolMap = new Map<string, LocalToolDef>();
  if (ollamaAvailable) {
    for (const lt of localTools) {
      localToolMap.set(lt.name, lt);
      allTools.push({ name: lt.name, description: lt.description, inputSchema: lt.inputSchema });
    }
    process.stderr.write(`[gateway] Registered ${localTools.length} local-only tools (Ollama: ${localOllama.config.model})\n`);
  } else {
    // Register only token_stats so user can see Ollama is down
    const statsOnly = localTools.find(t => t.name === "token_stats")!;
    localToolMap.set(statsOnly.name, statsOnly);
    allTools.push({ name: statsOnly.name, description: statsOnly.description, inputSchema: statsOnly.inputSchema });
    process.stderr.write(`[gateway] Ollama unavailable — local-only tools disabled (only token_stats registered)\n`);
  }

  // Create the gateway server
  const server = new Server(
    { name: "mcp-gateway", version: "1.0.0" },
    { capabilities: { tools: { listChanged: false } } }
  );

  // Handle listTools
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: allTools };
  });

  // Handle callTool — route to the correct child, with reconnect on failure
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const route = routeMap.get(toolName);
    const serverName = route?.child.config.name ?? "unknown";
    let args = request.params.arguments as Record<string, unknown> | undefined;
    const start = Date.now();

    if (!route) {
      // Check if it's a local-only tool (handled by Ollama directly)
      const localTool = localToolMap.get(toolName);
      if (localTool) {
        try {
          const result = await localTool.handler(args || {});
          writeAuditLog({ tool: toolName, server: "local-llm", args, status: "success", durationMs: Date.now() - start });
          return result;
        } catch (err: any) {
          writeAuditLog({ tool: toolName, server: "local-llm", args, status: "error", error: err.message, durationMs: Date.now() - start });
          return { content: [{ type: "text", text: `Local LLM error: ${err.message}. Is Ollama running? (ollama serve)` }], isError: true };
        }
      }

      writeAuditLog({ tool: toolName, server: "unknown", args, status: "error", error: `Unknown tool: ${toolName}`, durationMs: Date.now() - start });
      return {
        content: [{ type: "text", text: `Unknown tool: ${toolName}. Run "npm run catalog" to see all available tools.` }],
        isError: true,
      };
    }

    // Lazy spawn: start the server on first call
    if (route.child.lazy && !route.child.client) {
      if (!route.child.spawning) {
        route.child.spawning = (async () => {
          process.stderr.write(`[gateway] Spawning ${route.child.config.name} on demand...\n`);
          try {
            const { client, tools } = await connectChild(route.child.config);
            route.child.client = client;
            route.child.tools = tools;
            route.child.healthy = true;
            route.child.lazy = false;
            process.stderr.write(`[gateway] Spawned ${route.child.config.name}: ${tools.length} tools\n`);
            return true;
          } catch (err: any) {
            process.stderr.write(`[gateway] Failed to spawn ${route.child.config.name}: ${err.message}\n`);
            route.child.healthy = false;
            return false;
          } finally {
            route.child.spawning = undefined;
          }
        })();
      }
      const spawned = await route.child.spawning;
      if (!spawned || !route.child.client) {
        writeAuditLog({ tool: toolName, server: serverName, args, status: "error", error: "Server failed to start", durationMs: Date.now() - start });
        return { content: [{ type: "text", text: `Server ${serverName} failed to start. Check credentials and try again.` }], isError: true };
      }
    }

    // Pre-hooks (validation, context injection, blocking)
    const { args: processedArgs, blocked } = runPreHooks(route.originalName, args || {});
    if (blocked) {
      writeAuditLog({ tool: toolName, server: serverName, args, status: "blocked", error: blocked, durationMs: Date.now() - start });
      return { content: [{ type: "text", text: blocked }], isError: true };
    }
    args = processedArgs;

    // Cache short-circuit
    if (args.__cached) {
      const cached = args.__cached;
      delete args.__cached;
      writeAuditLog({ tool: toolName, server: serverName, args, status: "cached", durationMs: Date.now() - start });
      return cached;
    }

    // Rate limit check (use original tool name for matching)
    const rateLimitErr = checkRateLimit(route.originalName);
    if (rateLimitErr) {
      writeAuditLog({ tool: toolName, server: serverName, args, status: "rate_limited", error: rateLimitErr, durationMs: Date.now() - start });
      return {
        content: [{ type: "text", text: `${rateLimitErr}. Wait a moment and try again, or check "npm run status" for call counts.` }],
        isError: true,
      };
    }

    // Circuit breaker check (item 5)
    if (!canCall(route.child.circuit)) {
      const cooldownRemaining = Math.round((CIRCUIT_COOLDOWN_MS - (Date.now() - route.child.circuit.lastFailure)) / 1000);
      const msg = `Circuit breaker OPEN for ${serverName} — ${route.child.circuit.failures} consecutive failures. Retry in ${cooldownRemaining}s. Run "npm run doctor" to diagnose or "npm run setup:wizard" to reconfigure credentials.`;
      writeAuditLog({ tool: toolName, server: serverName, args, status: "circuit_open", error: msg, durationMs: Date.now() - start });
      return {
        content: [{ type: "text", text: msg }],
        isError: true,
      };
    }

    try {
      const result = await callWithRetry(route, args);
      recordSuccess(route.child.circuit);
      const processed = runPostHooks(route.originalName, args || {}, result);
      // Token-saving: compress large responses via local LLM before returning to expensive model
      const compressed = await tokenRouter.processResponse(route.originalName, processed);
      writeAuditLog({ tool: toolName, server: serverName, args, status: compressed.isError ? "error" : "success", durationMs: Date.now() - start });
      return compressed;
    } catch (err: any) {
      recordFailure(route.child.circuit);
      process.stderr.write(`[gateway] callTool error on ${route.child.config.name}: ${err.message}\n`);
      // Attempt reconnect
      const reconnected = await reconnectChild(route.child, routeMap, allTools);
      if (reconnected) {
        // Retry the call after reconnect
        const newRoute = routeMap.get(toolName);
        if (newRoute) {
          try {
            const result = await newRoute.child.client!.callTool({
              name: newRoute.originalName,
              arguments: args,
            });
            writeAuditLog({ tool: toolName, server: serverName, args, status: result.isError ? "error" : "success", durationMs: Date.now() - start });
            return result;
          } catch (retryErr: any) {
            writeAuditLog({ tool: toolName, server: serverName, args, status: "error", error: retryErr.message, durationMs: Date.now() - start });
            return {
              content: [{ type: "text", text: `Error after reconnect: ${retryErr.message}` }],
              isError: true,
            };
          }
        }
      }
      writeAuditLog({ tool: toolName, server: serverName, args, status: "error", error: err.message, durationMs: Date.now() - start });
      return {
        content: [{ type: "text", text: `Error calling ${route.originalName} on ${route.child.config.name}: ${err.message}. Run "npm run doctor" to check server health or "npm run logs --server ${route.child.config.name} --status error" for details.` }],
        isError: true,
      };
    }
  });

  // Periodic health check
  setInterval(async () => {
    for (const child of children) {
      if (!child.healthy || !child.client) continue;
      try {
        await child.client.listTools();
      } catch {
        process.stderr.write(`[gateway] Health check failed for ${child.config.name}\n`);
        child.healthy = false;
        await reconnectChild(child, routeMap, allTools);
      }
    }
  }, HEALTH_CHECK_INTERVAL_MS);

  // Start the gateway
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("[gateway] Running\n");

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    process.stderr.write(`[gateway] ${signal} received — shutting down gracefully\n`);
    // Log token savings stats
    if (tokenRouter.isAvailable()) {
      const s = tokenRouter.getStats();
      process.stderr.write(
        `[token-router] Session stats: ${s.localHandled}/${s.totalCalls} responses compressed locally, ` +
        `~${Math.round(s.tokensSaved / 4)} tokens saved, ${s.localErrors} errors, ` +
        `avg ${s.avgLocalLatencyMs}ms local latency\n`
      );
    }
    for (const child of children) {
      try { await child.client?.close(); } catch {}
    }
    process.stderr.write("[gateway] All child servers closed\n");
    process.exit(0);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  process.stderr.write(`[gateway] Fatal: ${err.message}\n`);
  process.exit(1);
});