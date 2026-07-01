// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * macOS extras — sets up LaunchAgents and MCP config.
 * Run: npm run setup:macos
 */

import { execSync } from "child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from "fs";
import { join, resolve } from "path";
import { homedir } from "os";

const HOME = homedir();
const ROOT = resolve(import.meta.dirname, "..");
const LAUNCH_AGENTS = join(HOME, "Library", "LaunchAgents");
const KIRO_MCP = join(HOME, ".kiro", "settings", "mcp.json");

console.log("\n🍎 Setting up macOS extras...\n");

// --- 1. MCP Config ---
console.log("1. MCP Gateway config");
const mcpDir = join(HOME, ".kiro", "settings");
if (!existsSync(mcpDir)) mkdirSync(mcpDir, { recursive: true });

const mcpConfig = {
  mcpServers: {
    gateway: {
      command: "node",
      args: [join(ROOT, "gateway", "dist", "gateway.js"), join(ROOT, "mcp-gateway.json")],
      cwd: ROOT,
    },
  },
};

if (existsSync(KIRO_MCP)) {
  const existing = JSON.parse(readFileSync(KIRO_MCP, "utf-8"));
  if (existing.mcpServers?.gateway) {
    console.log("   ✅ Already configured in mcp.json");
  } else {
    existing.mcpServers = { ...existing.mcpServers, ...mcpConfig.mcpServers };
    writeFileSync(KIRO_MCP, JSON.stringify(existing, null, 2));
    console.log("   ✅ Added gateway to existing mcp.json");
  }
} else {
  writeFileSync(KIRO_MCP, JSON.stringify(mcpConfig, null, 2));
  console.log("   ✅ Created mcp.json");
}

// --- 2. LaunchAgents ---
console.log("\n2. LaunchAgents");

const agents = [
  { name: "profile-agent", plist: "com.ai-mcp-servers.profile-agent.plist", dir: "profile-agent" },
  { name: "monitor-agent", plist: "com.mcp-tools.monitor-agent.plist", dir: "monitor-agent" },
];

if (!existsSync(LAUNCH_AGENTS)) mkdirSync(LAUNCH_AGENTS, { recursive: true });

for (const agent of agents) {
  const src = join(ROOT, agent.dir, agent.plist);
  const dest = join(LAUNCH_AGENTS, agent.plist);

  if (!existsSync(src)) {
    console.log(`   ⬚  ${agent.name} — plist not found, skipping`);
    continue;
  }

  copyFileSync(src, dest);
  try {
    execSync(`launchctl unload ${dest} 2>/dev/null`, { stdio: "ignore" });
    execSync(`launchctl load ${dest}`);
    console.log(`   ✅ ${agent.name} — loaded`);
  } catch {
    console.log(`   ⚠️  ${agent.name} — copied but failed to load (may need full disk access)`);
  }
}

// --- 3. Auto-update ---
console.log("\n3. Auto-update");
const autoUpdatePlist = join(ROOT, "auto-update.plist");
const autoUpdateDest = join(LAUNCH_AGENTS, "com.ai-mcp-servers.auto-update.plist");

if (existsSync(autoUpdatePlist)) {
  copyFileSync(autoUpdatePlist, autoUpdateDest);
  try {
    execSync(`launchctl unload ${autoUpdateDest} 2>/dev/null`, { stdio: "ignore" });
    execSync(`launchctl load ${autoUpdateDest}`);
    console.log("   ✅ Auto-update — loaded");
  } catch {
    console.log("   ⚠️  Auto-update — copied but failed to load");
  }
} else {
  console.log("   ⬚  Auto-update plist not found, skipping");
}

console.log("\n✅ macOS setup complete.\n");
console.log("   Gateway config: " + KIRO_MCP);
console.log("   LaunchAgents:   " + LAUNCH_AGENTS);
console.log("   Start gateway:  npm start\n");