// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Logs — tail the audit log with pretty formatting.
 * Run: npm run logs
 * Options: npm run logs -- --server jira --status error --last 50
 */

import { readFileSync, existsSync, watchFile } from "fs";
import { resolve } from "path";
import os from "os";

const AUDIT_LOG = resolve(os.homedir(), ".ai-mcp-servers", "audit.log");
const args = process.argv.slice(2);

const filterServer = args.includes("--server") ? args[args.indexOf("--server") + 1] : null;
const filterStatus = args.includes("--status") ? args[args.indexOf("--status") + 1] : null;
const limit = args.includes("--last") ? parseInt(args[args.indexOf("--last") + 1]) : 20;
const follow = args.includes("--follow") || args.includes("-f");

const COLORS = {
  success: "\x1b[32m",
  error: "\x1b[31m",
  rate_limited: "\x1b[33m",
  circuit_open: "\x1b[35m",
  reset: "\x1b[0m",
};

function formatEntry(entry) {
  const color = COLORS[entry.status] || "";
  const time = entry.ts?.slice(11, 19) || "";
  const duration = entry.durationMs ? `${entry.durationMs}ms` : "";
  return `${color}${time} ${entry.status.padEnd(13)}${COLORS.reset} ${entry.server?.padEnd(15) || ""} ${entry.tool?.padEnd(30) || ""} ${duration}`;
}

if (!existsSync(AUDIT_LOG)) {
  console.log("No audit log found. Start the gateway first.");
  process.exit(0);
}

function printLogs() {
  const lines = readFileSync(AUDIT_LOG, "utf-8").trim().split("\n").filter(Boolean);
  let entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

  if (filterServer) entries = entries.filter((e) => e.server === filterServer);
  if (filterStatus) entries = entries.filter((e) => e.status === filterStatus);

  const display = entries.slice(-limit);
  console.log(`\n${"Time".padEnd(9)} ${"Status".padEnd(13)} ${"Server".padEnd(15)} ${"Tool".padEnd(30)} Duration`);
  console.log("─".repeat(80));
  display.forEach((e) => console.log(formatEntry(e)));
  console.log(`\nShowing last ${display.length} of ${entries.length} entries\n`);
}

printLogs();

if (follow) {
  console.log("Watching for new entries... (Ctrl+C to stop)\n");
  let lastSize = readFileSync(AUDIT_LOG, "utf-8").length;
  watchFile(AUDIT_LOG, { interval: 1000 }, () => {
    const content = readFileSync(AUDIT_LOG, "utf-8");
    if (content.length > lastSize) {
      const newLines = content.slice(lastSize).trim().split("\n").filter(Boolean);
      for (const line of newLines) {
        try {
          const entry = JSON.parse(line);
          if (filterServer && entry.server !== filterServer) continue;
          if (filterStatus && entry.status !== filterStatus) continue;
          console.log(formatEntry(entry));
        } catch {}
      }
      lastSize = content.length;
    }
  });
}