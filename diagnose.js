// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Self-Diagnostic Tool — Validates all MCP server configurations and auto-fixes what it can.
 * 
 * Usage: node diagnose.js [--fix] [--quiet]
 *   --fix    Auto-fix issues where possible
 *   --quiet  Only show failures
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { execSync } from "child_process";

const HOME = homedir();
const AI_MCP_DIR = join(HOME, "Documents", "workspace", "ai-mcp-servers");
const FIX = process.argv.includes("--fix");
const QUIET = process.argv.includes("--quiet");

let passed = 0, failed = 0, fixed = 0;

function log(status, msg) {
  if (QUIET && status === "✅") return;
  console.log(`${status} ${msg}`);
}

function run(cmd, timeout = 10000) {
  try {
    return execSync(cmd, { timeout, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch (e) {
    return e.stdout?.trim() || e.message || "";
  }
}

function keychainGet(service) {
  return run(`security find-generic-password -a "$USER" -s "${service}" -w 2>/dev/null`);
}

function check(name, testFn, fixFn) {
  try {
    const result = testFn();
    if (result.ok) {
      passed++;
      log("✅", `${name}: ${result.msg || "OK"}`);
    } else {
      failed++;
      log("❌", `${name}: ${result.msg}`);
      if (FIX && fixFn) {
        try {
          const fixResult = fixFn();
          fixed++;
          log("🔧", `  Fixed: ${fixResult}`);
        } catch (e) {
          log("⚠️", `  Auto-fix failed: ${e.message}`);
        }
      } else if (fixFn) {
        log("💡", `  Run with --fix to auto-repair`);
      }
    }
  } catch (e) {
    failed++;
    log("❌", `${name}: Exception — ${e.message}`);
  }
}

// === CHECKS ===

// 1. Gateway config exists and is valid JSON
check("Gateway config", () => {
  const path = join(AI_MCP_DIR, "mcp-gateway.json");
  if (!existsSync(path)) return { ok: false, msg: "mcp-gateway.json not found" };
  try {
    const config = JSON.parse(readFileSync(path, "utf-8"));
    const count = config.servers?.length || 0;
    return { ok: count > 0, msg: count > 0 ? `${count} servers configured` : "No servers in config" };
  } catch { return { ok: false, msg: "Invalid JSON" }; }
});

// 2. All server index.js files exist
check("Server files", () => {
  const config = JSON.parse(readFileSync(join(AI_MCP_DIR, "mcp-gateway.json"), "utf-8"));
  const missing = [];
  for (const s of config.servers) {
    if (s.command === "node") {
      const path = join(AI_MCP_DIR, s.args[0]);
      if (!existsSync(path)) missing.push(s.args[0]);
    }
  }
  return missing.length === 0
    ? { ok: true, msg: "All server files present" }
    : { ok: false, msg: `Missing: ${missing.join(", ")}` };
});

// 3. Gateway dist is built
check("Gateway build", () => {
  const dist = join(AI_MCP_DIR, "gateway", "dist", "gateway.js");
  if (!existsSync(dist)) return { ok: false, msg: "gateway/dist/gateway.js not found" };
  const src = join(AI_MCP_DIR, "gateway", "src", "gateway.ts");
  const srcTime = existsSync(src) ? statSync(src).mtimeMs : 0;
  const distTime = statSync(dist).mtimeMs;
  if (srcTime > distTime) return { ok: false, msg: "Source newer than dist — rebuild needed" };
  return { ok: true, msg: "Built and up to date" };
}, () => {
  run(`cd "${join(AI_MCP_DIR, "gateway")}" && npm run build`, 30000);
  return "Rebuilt gateway/dist/gateway.js";
});

// 4. mcp-launch.sh is executable
check("mcp-launch.sh permissions", () => {
  const path = join(AI_MCP_DIR, "mcp-launch.sh");
  if (!existsSync(path)) return { ok: false, msg: "mcp-launch.sh not found" };
  const stat = statSync(path);
  const isExec = (stat.mode & 0o111) !== 0;
  return { ok: isExec, msg: isExec ? "Executable" : "Not executable" };
}, () => {
  chmodSync(join(AI_MCP_DIR, "mcp-launch.sh"), 0o755);
  return "Set permissions to 755";
});

// 5. Jira credentials
check("Jira API token", () => {
  const token = keychainGet("jira-api-token");
  if (!token) return { ok: false, msg: "Not in Keychain" };
  const code = run(`curl -s -o /dev/null -w "%{http_code}" "$JIRA_BASE_URL/rest/api/3/myself" -u "$(security find-generic-password -a $USER -s CONFLUENCE_EMAIL -w):$(security find-generic-password -s jira-api-token -w)" -H "Accept: application/json"`);
  return { ok: code === "200", msg: code === "200" ? "Authenticated" : `HTTP ${code} — token may be expired` };
});

// 6. GitHub auth
check("GitHub CLI auth", () => {
  const result = run("gh auth status 2>&1");
  const ok = result.includes("Logged in");
  return { ok, msg: ok ? "Authenticated" : "Not authenticated" };
});

// 7. AWS SIT
check("AWS SIT session", () => {
  const account = run("aws sts get-caller-identity --query Account --output text 2>/dev/null");
  return { ok: account === process.env.AWS_ACCOUNT_NONPROD, msg: account === process.env.AWS_ACCOUNT_NONPROD ? "Active" : `Got: ${account || "no session"}` };
});

// 8. AWS Shared
check("AWS Shared session", () => {
  const account = run("aws sts get-caller-identity --profile shared --query Account --output text 2>/dev/null");
  return { ok: account === process.env.AWS_ACCOUNT_PROD, msg: account === process.env.AWS_ACCOUNT_PROD ? "Active" : `Got: ${account || "no session"}` };
});

// 9. Veracode
check("Veracode credentials", () => {
  const id = keychainGet("veracode-api-id");
  const key = keychainGet("veracode-api-secret");
  return { ok: id && key, msg: id && key ? `ID: ${id.length} chars, Key: ${key.length} chars` : "Missing from Keychain" };
});

// 10. Dynatrace Nonprod
check("Dynatrace Nonprod", () => {
  const token = run("echo $DYNATRACE_NONPROD_API_TOKEN");
  if (!token) return { ok: false, msg: "Env var not set" };
  const code = run(`curl -s -o /dev/null -w "%{http_code}" "https://your-nonprod.live.dynatrace.com/api/v2/problems?from=-1h&to=now" -H "Authorization: Api-Token ${token}"`);
  return { ok: code === "200", msg: code === "200" ? "Authenticated" : `HTTP ${code}` };
});

// 11. Dynatrace Prod
check("Dynatrace Prod", () => {
  const token = run("echo $DYNATRACE_API_TOKEN");
  if (!token) return { ok: false, msg: "Env var not set" };
  const code = run(`curl -s -o /dev/null -w "%{http_code}" "https://your-prod.live.dynatrace.com/api/v2/problems?from=-1h&to=now" -H "Authorization: Api-Token ${token}"`);
  return { ok: code === "200", msg: code === "200" ? "Authenticated" : `HTTP ${code}` };
});

// 12. ServiceNow
check("ServiceNow credentials", () => {
  const user = keychainGet("SNOW_USERNAME");
  const pass = keychainGet("SNOW_PASSWORD");
  if (!user || !pass) return { ok: false, msg: "Missing from Keychain" };
  const code = run(`curl -s -o /dev/null -w "%{http_code}" -u "${user}:${pass}" "https://your-instance.service-now.com/api/now/table/incident?sysparm_limit=1"`);
  return { ok: code === "200", msg: code === "200" ? "Authenticated" : `HTTP ${code} — password likely expired` };
});

// 13. Oracle
check("Oracle credentials", () => {
  const user = keychainGet("ORACLE_USER");
  const pass = keychainGet("ORACLE_PASSWORD");
  return { ok: user && pass, msg: user && pass ? "Creds in Keychain" : "Missing from Keychain" };
});

// 14. Docker
check("Docker Desktop", () => {
  const result = run("docker info 2>/dev/null | grep 'Server Version'");
  return { ok: !!result, msg: result || "Not running" };
}, () => {
  run('open -a "Docker Desktop"');
  return "Started Docker Desktop (may take 15s to be ready)";
});

// 15. Node.js version
check("Node.js version", () => {
  const ver = run("node --version");
  const major = parseInt(ver.replace("v", ""));
  return { ok: major >= 20, msg: `${ver}${major < 20 ? " — upgrade to v20+" : ""}` };
});

// 16. Steering files
check("Steering files", () => {
  const dir = join(HOME, ".kiro", "steering");
  const required = ["user-profile.md", "auto-learned-rules.md"];
  const missing = required.filter(f => !existsSync(join(dir, f)));
  return { ok: missing.length === 0, msg: missing.length === 0 ? "All present" : `Missing: ${missing.join(", ")}` };
}, () => {
  const dir = join(HOME, ".kiro", "steering");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const profile = join(dir, "user-profile.md");
  if (!existsSync(profile)) writeFileSync(profile, "# User Profile (Auto-Generated)\n\n_Run profile-agent to populate._\n");
  const rules = join(dir, "auto-learned-rules.md");
  if (!existsSync(rules)) writeFileSync(rules, "# Auto-Learned Rules\n\n## Workflow\n\n## Communication\n\n## Tool Usage\n");
  return "Created missing steering files";
});

// 17. Profile agent launchd
check("Profile-agent launchd", () => {
  const plist = join(HOME, "Library", "LaunchAgents", "com.ai-mcp-servers.profile-agent.plist");
  if (!existsSync(plist)) return { ok: false, msg: "LaunchAgent plist not installed" };
  const loaded = run("launchctl list 2>/dev/null | grep profile-agent");
  return { ok: !!loaded, msg: loaded ? "Loaded and running" : "Plist exists but not loaded" };
}, () => {
  const plist = join(HOME, "Library", "LaunchAgents", "com.ai-mcp-servers.profile-agent.plist");
  if (existsSync(plist)) {
    run(`launchctl load "${plist}" 2>/dev/null`);
    return "Loaded launchd plist";
  }
  return "Plist not found — cannot auto-fix";
});

// 18. VPN connectivity
check("VPN (internal hosts)", () => {
  // Test Oracle (TCP 1521) and Prisma (HTTPS 443) separately
  const oracleOk = run('nc -z -w 5 oracle.dev.example.com 1521 2>/dev/null && echo OK || echo FAIL');
  const prismaCode = run('curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 "https://prisma.example.com" 2>/dev/null');
  
  if (oracleOk.includes("OK") && (prismaCode === "200" || prismaCode === "302")) {
    return { ok: true, msg: "Oracle + Prisma reachable" };
  } else if (oracleOk.includes("OK") && prismaCode === "000") {
    return { ok: false, msg: "Zscaler connected (Oracle works) but Prisma TLS handshake times out — Zscaler SSL inspection may be blocking prisma.example.com. Contact network team or use https://app2.prismacloud.io directly. NOTE: Prisma tokens expire after 1 hour — re-generate from Prisma Cloud console (Settings → Access Keys) when expired." };
  } else if (oracleOk.includes("OK")) {
    return { ok: false, msg: `Zscaler connected (Oracle works) but Prisma returned HTTP ${prismaCode}` };
  } else {
    return { ok: false, msg: "Not connected — VPN required (Oracle + Prisma unreachable)" };
  }
});

// === SUMMARY ===
console.log("\n" + "=".repeat(50));
console.log(`Results: ${passed} passed, ${failed} failed${fixed > 0 ? `, ${fixed} auto-fixed` : ""}`);
if (failed > 0 && !FIX) console.log("Run with --fix to auto-repair fixable issues.");