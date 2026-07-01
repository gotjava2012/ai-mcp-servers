// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Auto-generate standup from git/Jira/PR activity.
 * Usage: npm run standup [-- --days=3]
 */
import { execSync } from "child_process";
import { readdirSync, statSync } from "fs";
import { resolve } from "path";
import os from "os";

const days = parseInt(process.argv.find((a) => a.startsWith("--days="))?.split("=")[1] || "1");
const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

console.log(`\n📝 Standup — last ${days} day(s) (since ${since})\n`);
console.log("─".repeat(60));

// Git commits
console.log("\n**Commits:**");
try {
  const log = execSync(
    `git log --since="${since}" --oneline --author="$(git config user.email)" --no-merges 2>/dev/null || true`,
    { encoding: "utf-8", timeout: 5000 }
  ).trim();
  if (log) {
    log.split("\n").slice(0, 15).forEach((l) => console.log(`  • ${l}`));
  } else {
    console.log("  (none)");
  }
} catch {
  console.log("  (not in a git repo)");
}

// PRs authored/reviewed
console.log("\n**PRs:**");
try {
  const prs = execSync(
    `gh pr list --state all --author @me --json number,title,state,updatedAt --limit 10 2>/dev/null || echo "[]"`,
    { encoding: "utf-8", timeout: 10000 }
  );
  const items = JSON.parse(prs).filter((p) => p.updatedAt >= since);
  if (items.length > 0) {
    items.forEach((p) => console.log(`  • #${p.number} [${p.state}] ${p.title.slice(0, 50)}`));
  } else {
    console.log("  (none)");
  }
} catch {
  console.log("  (gh CLI not available)");
}

// Jira activity
console.log("\n**Jira (updated by me):**");
try {
  const issues = execSync(
    `gh api --method GET /repos 2>/dev/null || true`,
    { encoding: "utf-8", timeout: 1000 }
  );
  // Jira requires separate auth — just show a hint
  console.log("  Run: jira_search 'assignee = currentUser() AND updated >= -${days}d ORDER BY updated DESC'");
} catch {
  console.log("  (use jira_search tool for Jira activity)");
}

console.log("\n" + "─".repeat(60));