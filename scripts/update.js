// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Update — pull latest, rebuild, verify.
 * Run: npm run update
 */

import { execSync } from "child_process";
import { resolve } from "path";

const ROOT = resolve(import.meta.dirname, "..");

function run(cmd, label) {
  process.stdout.write(`  ${label}... `);
  try {
    execSync(cmd, { cwd: ROOT, stdio: "pipe" });
    console.log("✅");
    return true;
  } catch (e) {
    console.log("❌");
    console.error(`    ${e.stderr?.toString().trim() || e.message}`);
    return false;
  }
}

console.log("\n🔄 Updating ai-mcp-servers\n");

if (!run("git pull --rebase", "Pull latest")) {
  console.log("\n⚠️  Pull failed. Resolve conflicts and try again.\n");
  process.exit(1);
}

if (!run("npm install", "Install deps")) process.exit(1);
if (!run("npm run build", "Build all")) process.exit(1);

run("npm run preflight", "Credential check");

console.log("\n✅ Updated and rebuilt. Restart gateway to pick up changes: npm start\n");