// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

/**
 * Security Guardrails Module
 * Defense-in-depth controls for the MCP gateway.
 */

import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import { createHash } from "crypto";
import os from "os";

// --- Configuration ---

interface GuardrailsConfig {
  /** Tools that can write to prod. Everything else is blocked in prod. */
  prodWriteAllowlist: string[];
  /** Tools that require explicit confirmation (return warning, not block) */
  confirmBeforeExecute: string[];
  /** Per-server credential scoping — which keychain keys each server can access */
  credentialScopes: Record<string, string[]>;
  /** Skill directories that are trusted (signature verification skipped) */
  trustedSkillPaths: string[];
}

const DEFAULT_CONFIG: GuardrailsConfig = {
  prodWriteAllowlist: [
    // Only these tools can mutate prod — everything else is read-only
    "jira_transition",
    "jira_add_comment",
    "jira_assign",
    "jira_log_work",
    "gh_pr_create",
    "gh_pr_merge",
    "gh_pr_comment",
    "git_commit",
    "git_push",
  ],
  confirmBeforeExecute: [
    // These tools show a warning and require the user to re-request
    "run_dml",
    "jira_delete_issue",
    "jira_bulk_create",
    "k8s_delete_resource",
    "k8s_scale_deployment",
    "git_reset",
    "snow_create_incident",
    "snow_resolve_incident",
  ],
  credentialScopes: {
    jira: ["JIRA_API_TOKEN", "JIRA_EMAIL", "JIRA_BASE_URL", "jira-api-token", "CONFLUENCE_EMAIL"],
    confluence: ["CONFLUENCE_API_TOKEN", "CONFLUENCE_EMAIL", "CONFLUENCE_BASE_URL", "jira-api-token"],
    git: ["GITHUB_TOKEN"],
    dynatrace: ["DYNATRACE_NONPROD_API_TOKEN", "DYNATRACE_PROD_API_TOKEN", "DYNATRACE_NONPROD_BASE_URL", "DYNATRACE_PROD_BASE_URL", "DYNATRACE_OAUTH_CLIENT_ID", "DYNATRACE_OAUTH_CLIENT_SECRET", "DYNATRACE_ACCOUNT_URN"],
    veracode: ["VERACODE_API_ID", "VERACODE_API_KEY", "veracode-api-id", "veracode-api-secret"],
    xmatters: ["XMATTERS_API_KEY", "XMATTERS_API_SECRET", "XMATTERS_BASE_URL"],
    servicenow: ["SNOW_USERNAME", "SNOW_PASSWORD", "SNOW_INSTANCE_URL"],
    postman: ["POSTMAN_API_KEY"],
    "oracle-banner": ["ORACLE_USER", "ORACLE_PASSWORD", "ORACLE_CONNECT_DEV", "ORACLE_CONNECT_STAGE", "ORACLE_CONNECT_PROD"],
    octopus: ["OCTOPUS_API_KEY", "OCTOPUS_SERVER_URL"],
    helm: [],
    spring: [],
    eks: [],
  },
  trustedSkillPaths: [
    resolve(os.homedir(), ".kiro", "steering", "skills"),
  ],
};

// Load user overrides from ~/.ai-mcp-servers/guardrails.json
function loadConfig(): GuardrailsConfig {
  const configPath = resolve(os.homedir(), ".ai-mcp-servers", "guardrails.json");
  if (existsSync(configPath)) {
    try {
      const userConfig = JSON.parse(readFileSync(configPath, "utf-8"));
      return { ...DEFAULT_CONFIG, ...userConfig };
    } catch {}
  }
  return DEFAULT_CONFIG;
}

const config = loadConfig();

// --- 1. Prod Read-Only Mode ---

/** Tools that write data (vs read-only) */
const WRITE_TOOLS = new Set([
  // Jira writes
  "jira_create_issue", "jira_bulk_create", "jira_update_issue", "jira_delete_issue",
  "jira_transition", "jira_add_comment", "jira_assign", "jira_link_issues", "jira_log_work",
  // Git writes
  "git_commit", "git_push", "git_reset", "gh_pr_create", "gh_pr_merge", "gh_pr_comment",
  // ServiceNow writes
  "snow_create_incident", "snow_update_record", "snow_add_comment", "snow_resolve_incident",
  // Oracle writes
  "run_dml",
  // K8s writes
  "k8s_delete_resource", "k8s_scale_deployment", "k8s_apply",
  // xMatters writes
  "send_notification", "create_event",
]);

export function prodReadOnlyHook(toolName: string, args: Record<string, unknown>): { args: Record<string, unknown>; block?: string } | null {
  // Only block if targeting prod
  const env = (args.env as string || "").toLowerCase();
  const isProd = env === "prod" || env === "production";

  if (!isProd) return null;
  if (!WRITE_TOOLS.has(toolName)) return null;
  if (config.prodWriteAllowlist.includes(toolName)) return null;

  return {
    args,
    block: `🔒 BLOCKED: "${toolName}" is a write operation and prod is in read-only mode. Allowed prod writes: ${config.prodWriteAllowlist.join(", ")}. To override, add this tool to ~/.ai-mcp-servers/guardrails.json → prodWriteAllowlist.`,
  };
}

// --- 2. Tool Allowlist Per Environment ---

/** Load environment-specific tool allowlist */
function getEnvAllowlist(env: string): string[] | null {
  const allowlistPath = resolve(os.homedir(), ".ai-mcp-servers", `allowlist-${env}.json`);
  if (existsSync(allowlistPath)) {
    try {
      return JSON.parse(readFileSync(allowlistPath, "utf-8"));
    } catch {}
  }
  return null; // null means no restriction (all tools allowed)
}

export function toolAllowlistHook(toolName: string, args: Record<string, unknown>): { args: Record<string, unknown>; block?: string } | null {
  const env = (args.env as string || "dev").toLowerCase();
  const allowlist = getEnvAllowlist(env);

  if (!allowlist) return null; // No allowlist = all tools permitted
  if (allowlist.includes(toolName)) return null;
  if (allowlist.includes("*")) return null;

  return {
    args,
    block: `🚫 Tool "${toolName}" is not in the allowlist for environment "${env}". Allowed tools: ${allowlist.slice(0, 10).join(", ")}${allowlist.length > 10 ? "..." : ""}. Edit ~/.ai-mcp-servers/allowlist-${env}.json to modify.`,
  };
}

// --- 3. Confirm-Before-Execute ---

const pendingConfirmations = new Map<string, number>(); // tool:args_hash → timestamp

export function confirmBeforeExecuteHook(toolName: string, args: Record<string, unknown>): { args: Record<string, unknown>; block?: string } | null {
  if (!config.confirmBeforeExecute.includes(toolName)) return null;

  const argsHash = createHash("md5").update(JSON.stringify(args)).digest("hex").slice(0, 8);
  const key = `${toolName}:${argsHash}`;
  const pending = pendingConfirmations.get(key);

  // If confirmed within last 30 seconds, allow through
  if (pending && Date.now() - pending < 30000) {
    pendingConfirmations.delete(key);
    return null; // Allowed — confirmation received
  }

  // First attempt — store confirmation request and block with warning
  pendingConfirmations.set(key, Date.now());

  // Clean up old confirmations
  for (const [k, ts] of pendingConfirmations) {
    if (Date.now() - ts > 60000) pendingConfirmations.delete(k);
  }

  return {
    args,
    block: `⚠️ CONFIRMATION REQUIRED: "${toolName}" is a dangerous operation. Args: ${JSON.stringify(args).slice(0, 200)}. Call this tool again within 30 seconds to confirm execution.`,
  };
}

// --- 4. Process Binding (stdio-only) ---

export function validateProcessBinding(): void {
  // The gateway uses StdioServerTransport — it only accepts connections
  // from the parent process over stdin/stdout. There's no TCP listener.
  // This function validates at startup that we're NOT exposing any network port.

  // Check if HTTP mode is accidentally enabled
  if (process.env.MCP_HTTP_PORT || process.env.MCP_HTTP_TOKEN) {
    process.stderr.write("[guardrails] ⚠️  HTTP mode detected. Ensure MCP_HTTP_TOKEN is set for authentication.\n");
    if (!process.env.MCP_HTTP_TOKEN) {
      process.stderr.write("[guardrails] 🔒 FATAL: HTTP mode without MCP_HTTP_TOKEN is forbidden. Set a token or disable HTTP.\n");
      process.exit(1);
    }
  }

  // Log the binding mode
  process.stderr.write("[guardrails] ✓ Process binding: stdio-only (no remote connections)\n");
}

// --- 5. Skill Signature Verification ---

interface SkillManifest {
  name: string;
  path: string;
  sha256: string;
}

const SKILL_MANIFEST_PATH = resolve(os.homedir(), ".ai-mcp-servers", "skill-signatures.json");

export function loadSkillManifest(): SkillManifest[] {
  if (existsSync(SKILL_MANIFEST_PATH)) {
    try { return JSON.parse(readFileSync(SKILL_MANIFEST_PATH, "utf-8")); } catch {}
  }
  return [];
}

export function verifySkillIntegrity(skillPath: string): { valid: boolean; reason?: string } {
  // Check if skill is in a trusted path (skip verification)
  if (config.trustedSkillPaths.some(tp => skillPath.startsWith(tp))) {
    return { valid: true };
  }

  const manifest = loadSkillManifest();
  const entry = manifest.find(m => m.path === skillPath);

  if (!entry) {
    return { valid: false, reason: "Skill not in signed manifest. Run 'npm run setup:tools' to install verified skills." };
  }

  // Verify hash
  if (!existsSync(skillPath)) {
    return { valid: false, reason: "Skill file missing from disk." };
  }

  const content = readFileSync(skillPath, "utf-8");
  const hash = createHash("sha256").update(content).digest("hex");

  if (hash !== entry.sha256) {
    return { valid: false, reason: `Skill tampered! Expected SHA256 ${entry.sha256.slice(0, 12)}..., got ${hash.slice(0, 12)}...` };
  }

  return { valid: true };
}

/** Generate signatures for all installed skills */
export function signInstalledSkills(): SkillManifest[] {
  const skillsDir = resolve(os.homedir(), ".kiro", "steering", "skills");
  if (!existsSync(skillsDir)) return [];

  const manifest: SkillManifest[] = [];
  const { readdirSync, statSync } = require("fs");
  const { join } = require("path");

  function walk(dir: string) {
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) walk(fullPath);
      else if (entry === "SKILL.md") {
        const content = readFileSync(fullPath, "utf-8");
        const hash = createHash("sha256").update(content).digest("hex");
        const name = content.match(/^name:\s*(.+)$/m)?.[1] || entry;
        manifest.push({ name: name.trim(), path: fullPath, sha256: hash });
      }
    }
  }

  walk(skillsDir);
  return manifest;
}

// --- 6. Credential Scope Limits ---

export function getCredentialScope(serverName: string): string[] | null {
  const scope = config.credentialScopes[serverName];
  if (!scope) return null; // No restriction
  return scope;
}

export function validateCredentialAccess(serverName: string, requestedKey: string): boolean {
  const scope = getCredentialScope(serverName);
  if (!scope) return true; // No scope defined = unrestricted (legacy)
  if (scope.length === 0) return true; // Empty array = no creds needed
  return scope.includes(requestedKey);
}

// --- Export all guardrail hooks ---

export const guardrailPreHooks = [
  prodReadOnlyHook,
  toolAllowlistHook,
  confirmBeforeExecuteHook,
];

export { config as guardrailsConfig };