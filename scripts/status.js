// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Status dashboard — shows server health at a glance.
 * Run: npm run status
 */

import { readFileSync, existsSync, statSync } from "fs";
import { resolve } from "path";
import os from "os";

const AUDIT_DIR = resolve(os.homedir(), ".ai-mcp-servers");
const AUDIT_LOG = resolve(AUDIT_DIR, "audit.log");
const CONFIG = resolve(import.meta.dirname, "..", "mcp-gateway.json");

console.log("\n📊 Gateway Status\n");

// Server registry
const config = JSON.parse(readFileSync(CONFIG, "utf-8"));
console.log(`  Registered servers: ${config.servers.length}`);

// Audit log stats
if (existsSync(AUDIT_LOG)) {
  const lines = readFileSync(AUDIT_LOG, "utf-8").trim().split("\n").filter(Boolean);
  const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const today = new Date().toISOString().slice(0, 10);
  const todayEntries = entries.filter((e) => e.ts?.startsWith(today));
  
  const byServer = {};
  const byStatus = { success: 0, error: 0, rate_limited: 0, circuit_open: 0 };

  for (const e of todayEntries) {
    byServer[e.server] = (byServer[e.server] || 0) + 1;
    if (byStatus[e.status] !== undefined) byStatus[e.status]++;
    else byStatus.success++;
  }

  console.log(`  Calls today: ${todayEntries.length}`);
  console.log(`  Success: ${byStatus.success} | Errors: ${byStatus.error} | Rate limited: ${byStatus.rate_limited}`);
  console.log("");
  console.log("  Calls by server (today):");
  
  Object.entries(byServer)
    .sort((a, b) => b[1] - a[1])
    .forEach(([server, count]) => {
      console.log(`    ${server.padEnd(20)} ${count} calls`);
    });

  // Last call
  if (entries.length > 0) {
    const last = entries[entries.length - 1];
    const ago = Math.round((Date.now() - new Date(last.ts).getTime()) / 60000);
    console.log(`\n  Last call: ${last.tool} (${last.server}) — ${ago} min ago`);
  }
} else {
  console.log("  No audit log found — gateway hasn't been used yet.");
}

// Log file size
if (existsSync(AUDIT_LOG)) {
  const size = statSync(AUDIT_LOG).size;
  console.log(`  Audit log: ${(size / 1024).toFixed(1)} KB`);
}

console.log("");