#!/usr/bin/env node

/**
 * Smoke test for all MCP servers.
 * Verifies each server starts, responds to listTools, and returns valid tool definitions.
 * Does NOT call actual APIs — only checks the server process is healthy.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { existsSync } from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");

const servers = [
  { name: "jira", path: "jira-server/index.js", minTools: 10, needsEnv: true },
  { name: "git", path: "git-mcp-server/index.js", minTools: 30, needsEnv: false },
  { name: "dynatrace", path: "dynatrace-mcp-server/index.js", minTools: 10, needsEnv: true },
  { name: "veracode", path: "veracode-mcp-server/index.js", minTools: 5, needsEnv: true },
  { name: "postman", path: "postman-mcp-server/index.js", minTools: 10, needsEnv: true },
  { name: "spring", path: "spring-mcp-server/index.js", minTools: 15, needsEnv: false },
  { name: "eks", path: "eks-mcp-server/index.js", minTools: 40, needsEnv: false },
  { name: "xmatters", path: "xmatters-mcp-server/index.js", minTools: 8, needsEnv: true },
  { name: "confluence", path: "confluence-mcp-server/index.js", minTools: 5, needsEnv: true },
  { name: "helm", path: "helm-mcp-server/index.js", minTools: 3, needsEnv: false },
  { name: "servicenow", path: "servicenow-mcp-server/index.js", minTools: 4, needsEnv: true },
  { name: "oracle-banner", path: "oracle-banner-mcp-server/index.js", minTools: 5, needsEnv: true },
  { name: "octopus", command: "npx", args: ["-y", "@octopusdeploy/mcp-server", "--read-only"], minTools: 5, needsEnv: true },
];

let passed = 0;
let failed = 0;
let skipped = 0;
const withCreds = process.argv.includes("--with-creds");

async function testServer(server) {
  const hasPath = !!server.path;
  const fullPath = hasPath ? resolve(repoRoot, server.path) : null;

  if (hasPath && !existsSync(fullPath!)) {
    console.log(`  ⊘ ${server.name}: index.js not found — skipped`);
    skipped++;
    return;
  }

  // Check node_modules exists
  if (hasPath) {
    const serverDir = dirname(fullPath!);
    if (!existsSync(resolve(serverDir, "node_modules"))) {
      console.log(`  ⊘ ${server.name}: node_modules missing (run npm install) — skipped`);
      skipped++;
      return;
    }
  }

  const transport = new StdioClientTransport({
    command: server.command || "node",
    args: server.args || [fullPath!],
    cwd: repoRoot,
    env: process.env as Record<string, string>,
  });

  const client = new Client({ name: "smoke-test", version: "1.0.0" });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();

    // Verify tools array exists and has expected minimum
    if (!Array.isArray(tools)) {
      console.log(`  ✗ ${server.name}: listTools did not return an array`);
      failed++;
    } else if (tools.length < server.minTools) {
      console.log(`  ✗ ${server.name}: expected >= ${server.minTools} tools, got ${tools.length}`);
      failed++;
    } else {
      // Verify each tool has required fields
      const invalid = tools.filter((t) => !t.name || !t.inputSchema);
      if (invalid.length > 0) {
        console.log(`  ✗ ${server.name}: ${invalid.length} tools missing name or inputSchema`);
        failed++;
      } else {
        console.log(`  ✓ ${server.name}: ${tools.length} tools`);
        passed++;
      }
    }

    await client.close();
  } catch (err) {
    const msg = (err as Error).message;
    if (!withCreds && server.needsEnv && msg.includes("Connection closed")) {
      console.log(`  ⊘ ${server.name}: needs credentials (expected in CI) — skipped`);
      skipped++;
    } else {
      console.log(`  ✗ ${server.name}: ${msg}`);
      failed++;
    }
    try { await client.close(); } catch {}
  }
}

async function main() {
  console.log("MCP Server Smoke Tests\n");

  for (const server of servers) {
    await testServer(server);
  }

  console.log(`\n${"=".repeat(40)}`);
  console.log(`Results: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  console.log(`${"=".repeat(40)}`);

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Smoke test runner failed:", err.message);
  process.exit(1);
});
