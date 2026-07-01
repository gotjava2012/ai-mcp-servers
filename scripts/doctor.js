// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Doctor — verifies the full stack is working end-to-end.
 * Run: npm run doctor
 */

import { execSync, spawn } from "child_process";
import { existsSync } from "fs";
import { resolve } from "path";

const ROOT = resolve(import.meta.dirname, "..");
const GATEWAY_JS = resolve(ROOT, "gateway", "dist", "gateway.js");
const CONFIG = resolve(ROOT, "mcp-gateway.json");

console.log("\n🩺 Doctor: Checking ai-mcp-servers health...\n");

let issues = 0;

// 1. Node version
const nodeVersion = process.version.slice(1).split(".")[0];
if (parseInt(nodeVersion) < 20) {
  console.log(`  ❌ Node.js ${process.version} — need >= 20`);
  issues++;
} else {
  console.log(`  ✅ Node.js ${process.version}`);
}

// 2. Build artifacts exist
const checks = [
  { path: "packages/sdk/dist/index.js", name: "SDK" },
  { path: "packages/jira-server/dist/index.js", name: "Jira server" },
  { path: "packages/dynatrace-server/dist/index.js", name: "Dynatrace server" },
  { path: "packages/git-server/dist/index.js", name: "Git server" },
  { path: "gateway/dist/gateway.js", name: "Gateway" },
];

console.log("");
console.log("  Build artifacts:");
for (const { path, name } of checks) {
  const full = resolve(ROOT, path);
  if (existsSync(full)) {
    console.log(`    ✅ ${name}`);
  } else {
    console.log(`    ❌ ${name} — run: npm run build`);
    issues++;
  }
}

// 3. Gateway config
console.log("");
if (existsSync(CONFIG)) {
  try {
    const config = JSON.parse(execSync(`cat ${CONFIG}`, { encoding: "utf-8" }));
    const servers = config.servers || [];
    console.log(`  ✅ Gateway config: ${servers.length} servers registered`);
  } catch {
    console.log("  ❌ Gateway config: invalid JSON");
    issues++;
  }
} else {
  console.log("  ❌ Gateway config: mcp-gateway.json not found");
  issues++;
}

// 4. Credentials
console.log("");
console.log("  Credentials:");
try {
  const output = execSync("node scripts/preflight.js", { encoding: "utf-8", cwd: ROOT });
  const match = output.match(/(\d+) ready, (\d+) skipped, (\d+) incomplete/);
  if (match) {
    const [, ready, skipped, incomplete] = match;
    console.log(`    ✅ ${ready} servers ready, ${skipped} skipped, ${incomplete} incomplete`);
    if (parseInt(incomplete) > 0) issues++;
  }
} catch {
  console.log("    ⚠️  Preflight check failed");
}

// 5. Gateway smoke test (start, wait 3s, check it responds to list_tools, kill)
console.log("");
console.log("  Gateway smoke test:");
if (existsSync(GATEWAY_JS)) {
  try {
    const gw = spawn("node", [GATEWAY_JS, CONFIG], {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });

    let responded = false;

    // Send a JSON-RPC initialize request
    const initMsg = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "doctor", version: "1.0" } },
    });

    setTimeout(() => {
      gw.stdin.write(`Content-Length: ${Buffer.byteLength(initMsg)}\r\n\r\n${initMsg}`);
    }, 2000);

    gw.stdout.on("data", (data) => {
      if (data.toString().includes('"result"')) {
        responded = true;
      }
    });

    setTimeout(() => {
      gw.kill();
      if (responded) {
        console.log("    ✅ Gateway starts and responds to initialize");
      } else {
        console.log("    ⚠️  Gateway started but no response (may need credentials)");
      }

      // Summary
      console.log(`\n📊 ${issues === 0 ? "✅ All clear" : `⚠️  ${issues} issue(s) found`}\n`);
      process.exit(issues > 0 ? 1 : 0);
    }, 5000);
  } catch (e) {
    console.log(`    ❌ Gateway failed to start: ${e.message}`);
    issues++;
  }
} else {
  console.log("    ❌ Gateway not built — run: npm run build");
  issues++;
  console.log(`\n📊 ⚠️  ${issues} issue(s) found\n`);
  process.exit(1);
}