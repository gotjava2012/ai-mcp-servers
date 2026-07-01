// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Cross-repo PR dashboard — shows open PRs across frequently worked repos.
 * Usage: npm run prs
 */
import { execSync } from "child_process";

const repos = [
  "gotjava2012/ai-mcp-servers",
  "gotjava2012/example-service-1",
  "gotjava2012/example-service-2",
  "gotjava2012/example-service-3",
  "gotjava2012/example-cron",
];

console.log("📋 PR Dashboard\n");
console.log("─".repeat(80));

for (const repo of repos) {
  try {
    const prs = execSync(
      `gh pr list --repo ${repo} --state open --json number,title,author,reviewDecision,statusCheckRollup,updatedAt --limit 10`,
      { encoding: "utf-8", timeout: 15000 }
    );
    const items = JSON.parse(prs);
    if (items.length === 0) continue;

    console.log(`\n${repo} (${items.length} open)`);
    for (const pr of items) {
      const review = pr.reviewDecision === "APPROVED" ? "✅" : pr.reviewDecision === "CHANGES_REQUESTED" ? "🔴" : "⏳";
      const ci = pr.statusCheckRollup?.some((c) => c.conclusion === "FAILURE") ? "❌" : "✓";
      console.log(`  #${pr.number} ${review} ${ci} ${pr.title.slice(0, 50)} (@${pr.author?.login})`);
    }
  } catch {
    // Skip repos without access
  }
}
console.log("\n" + "─".repeat(80));