// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Interactive server installer — pick which servers to build and configure.
 * Usage: npm run install:pick
 */
import { createInterface } from "readline";
import { execSync } from "child_process";
import { readdirSync, existsSync } from "fs";
import { resolve } from "path";

const PROJECT_DIR = resolve(import.meta.dirname, "..");
const PACKAGES_DIR = resolve(PROJECT_DIR, "packages");

// Discover available servers
const servers = readdirSync(PACKAGES_DIR)
  .filter(d => d.endsWith("-server") && existsSync(resolve(PACKAGES_DIR, d, "package.json")))
  .map(d => d.replace(/-server$/, ""));

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise(r => rl.question(q, r));

async function main() {
  console.log("\n🔧 AI MCP Servers — Selective Install\n");
  console.log("Available servers:\n");

  servers.forEach((s, i) => console.log(`  ${String(i + 1).padStart(2)}. ${s}`));
  console.log(`  ${String(servers.length + 1).padStart(2)}. ALL`);

  console.log("\nEnter numbers separated by commas (e.g. 1,3,5) or 'all':");
  const answer = await ask("> ");

  let selected;
  if (answer.trim().toLowerCase() === "all" || answer.trim() === String(servers.length + 1)) {
    selected = servers;
  } else {
    const indices = answer.split(",").map(s => parseInt(s.trim()) - 1).filter(i => i >= 0 && i < servers.length);
    selected = indices.map(i => servers[i]);
  }

  if (selected.length === 0) {
    console.log("No servers selected. Exiting.");
    rl.close();
    return;
  }

  console.log(`\n📦 Installing: ${selected.join(", ")}\n`);

  // Always build SDK first
  console.log("Building SDK...");
  execSync("npm run build:sdk", { cwd: PROJECT_DIR, stdio: "inherit" });

  // Build selected servers
  for (const server of selected) {
    const pkg = `packages/${server}-server`;
    console.log(`\nBuilding ${server}...`);
    try {
      execSync(`npm run build -w ${pkg}`, { cwd: PROJECT_DIR, stdio: "inherit" });
      console.log(`  ✅ ${server}`);
    } catch {
      console.log(`  ❌ ${server} — build failed`);
    }
  }

  // Build gateway
  console.log("\nBuilding gateway...");
  execSync("npm run build:gateway", { cwd: PROJECT_DIR, stdio: "inherit" });

  console.log(`\n✅ Done — ${selected.length} server(s) installed.`);
  console.log("Run 'npm start' to launch the gateway.\n");
  rl.close();
}

main();