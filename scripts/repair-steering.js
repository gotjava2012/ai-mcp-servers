// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Kiro Steering Repair Tool
 * Detects and repairs corrupted steering files, restoring Kiro to working order.
 * 
 * Usage: node repair-steering.js [--force]
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { execSync } from "child_process";

const HOME = homedir();
const KIRO_DIR = join(HOME, ".kiro");
const STEERING_DIR = join(KIRO_DIR, "steering");
const STATE_PATH = join(HOME, ".ai-mcp-servers", "profile-state.json");
const FORCE = process.argv.includes("--force");

let issues = 0;
let fixed = 0;

function log(msg) { console.log(`  ${msg}`); }
function warn(msg) { issues++; console.log(`  ⚠️  ${msg}`); }
function ok(msg) { fixed++; console.log(`  ✓  ${msg}`); }

// --- Validators ---

function isValidUtf8(content) {
  try {
    return Buffer.from(content, "utf-8").toString("utf-8") === content;
  } catch { return false; }
}

function isValidMarkdown(content) {
  if (!content || content.length === 0) return false;
  if (!isValidUtf8(content)) return false;
  if (content.includes("\0")) return false; // binary data
  // Check it starts with a heading or frontmatter
  const trimmed = content.trimStart();
  return trimmed.startsWith("#") || trimmed.startsWith("---") || trimmed.startsWith("_");
}

function isValidJson(content) {
  try { JSON.parse(content); return true; } catch { return false; }
}

// --- Repairs ---

function repairSteeringDir() {
  console.log("\n🔧 Checking steering directory...");
  
  if (!existsSync(STEERING_DIR)) {
    mkdirSync(STEERING_DIR, { recursive: true });
    ok("Created missing steering directory");
  } else {
    log("Directory exists");
  }
}

function repairSteeringFiles() {
  console.log("\n🔧 Checking steering files...");

  if (!existsSync(STEERING_DIR)) return;

  const files = readdirSync(STEERING_DIR).filter(f => f.endsWith(".md"));
  
  if (files.length === 0) {
    warn("No steering files found — regenerating profile");
    regenerateProfile();
    return;
  }

  for (const file of files) {
    const path = join(STEERING_DIR, file);
    let content;
    
    try {
      content = readFileSync(path, "utf-8");
    } catch (err) {
      warn(`Cannot read ${file}: ${err.message}`);
      unlinkSync(path);
      ok(`Removed unreadable ${file}`);
      continue;
    }

    // Check for corruption
    if (!isValidMarkdown(content)) {
      warn(`${file} is corrupted (invalid markdown/binary content)`);
      unlinkSync(path);
      ok(`Removed corrupted ${file}`);
      continue;
    }

    // Check for excessive size (profile shouldn't be >100KB)
    const stat = statSync(path);
    if (stat.size > 100 * 1024) {
      warn(`${file} is oversized (${Math.round(stat.size / 1024)}KB) — truncating`);
      unlinkSync(path);
      ok(`Removed oversized ${file}`);
      continue;
    }

    // Check for zero-byte file
    if (stat.size === 0) {
      warn(`${file} is empty`);
      unlinkSync(path);
      ok(`Removed empty ${file}`);
      continue;
    }

    log(`${file} — OK (${Math.round(stat.size / 1024)}KB)`);
  }
}

function repairProfileState() {
  console.log("\n🔧 Checking profile-agent state...");

  if (!existsSync(STATE_PATH)) {
    warn("No profile state found — will be created on next agent run");
    return;
  }

  const content = readFileSync(STATE_PATH, "utf-8");
  if (!isValidJson(content)) {
    warn("profile-state.json is corrupted");
    unlinkSync(STATE_PATH);
    ok("Removed corrupted state (agent will rebuild on next run)");
    return;
  }

  const state = JSON.parse(content);
  if (!state.toolCounts || !state.lastRun) {
    warn("profile-state.json has missing fields");
    if (FORCE) {
      unlinkSync(STATE_PATH);
      ok("Removed incomplete state (--force)");
    } else {
      log("Run with --force to reset");
    }
    return;
  }

  log(`State OK — last run: ${state.lastRun}`);
}

function regenerateProfile() {
  console.log("\n🔧 Regenerating user profile...");

  // Try restoring from backup first
  const backupDir = join(HOME, ".ai-mcp-servers", "steering-backups");
  const backupFile = join(backupDir, "user-profile.md.bak");
  if (existsSync(backupFile)) {
    const backup = readFileSync(backupFile, "utf-8");
    if (isValidMarkdown(backup)) {
      writeFileSync(join(STEERING_DIR, "user-profile.md"), backup);
      ok("Restored user-profile.md from backup");

      // Also restore rules if available
      const rulesBackup = join(backupDir, "auto-learned-rules.md.bak");
      if (existsSync(rulesBackup)) {
        const rulesContent = readFileSync(rulesBackup, "utf-8");
        if (isValidMarkdown(rulesContent)) {
          writeFileSync(join(STEERING_DIR, "auto-learned-rules.md"), rulesContent);
          ok("Restored auto-learned-rules.md from backup");
        }
      }
      return;
    }
  }

  // No valid backup — regenerate from scratch
  const analyzeScript = join(HOME, "Documents", "workspace", "ai-mcp-servers", "profile-agent", "analyze.js");
  if (!existsSync(analyzeScript)) {
    warn("Cannot find profile-agent/analyze.js — manual regeneration needed");
    return;
  }

  try {
    execSync(`node "${analyzeScript}"`, { timeout: 30000, stdio: "pipe", cwd: join(analyzeScript, "..") });
    if (existsSync(join(STEERING_DIR, "user-profile.md"))) {
      ok("Profile regenerated successfully");
    } else {
      warn("Profile generation ran but no file was created");
    }
  } catch (err) {
    warn(`Profile generation failed: ${err.message}`);
    // Write a minimal fallback so Kiro doesn't break
    writeMinimalProfile();
  }
}

function writeMinimalProfile() {
  const minimal = `# User Profile (Auto-Generated)

_Last updated: ${new Date().toISOString()}_
_This is a minimal fallback profile. The profile-agent will rebuild it on next run._
`;
  writeFileSync(join(STEERING_DIR, "user-profile.md"), minimal);
  ok("Wrote minimal fallback profile");
}

function repairLaunchdAgent() {
  console.log("\n🔧 Checking profile-agent launchd service...");

  const plistPath = join(HOME, "Library", "LaunchAgents", "com.ai-mcp-servers.profile-agent.plist");
  
  try {
    const result = execSync("launchctl list | grep profile-agent", { encoding: "utf-8", timeout: 5000 });
    if (result.includes("profile-agent")) {
      log("launchd agent is loaded");
      return;
    }
  } catch {}

  warn("Profile-agent launchd service not running");

  if (existsSync(plistPath)) {
    try {
      execSync(`launchctl load "${plistPath}"`, { timeout: 5000 });
      ok("Reloaded launchd agent");
    } catch {
      warn("Failed to reload — may need manual intervention");
    }
  } else {
    warn("Plist not installed. Run: npm run setup:macos");
  }
}

function repairAutoLearnedRules() {
  console.log("\n🔧 Checking auto-learned rules...");

  const rulesPath = join(STEERING_DIR, "auto-learned-rules.md");
  if (!existsSync(rulesPath)) {
    log("No auto-learned rules file (will be created when patterns emerge)");
    return;
  }

  const content = readFileSync(rulesPath, "utf-8");
  if (!isValidMarkdown(content)) {
    warn("auto-learned-rules.md is corrupted");
    const header = `# Auto-Learned Rules\n\n_Generated by profile-agent. These rules were learned from repeated corrections and stated preferences._\n\n## Workflow\n\n## Communication\n\n## Tool Usage\n`;
    writeFileSync(rulesPath, header);
    ok("Reset auto-learned-rules.md to default template");
  } else {
    log(`auto-learned-rules.md — OK`);
  }
}

// --- Main ---

console.log("🩺 Kiro Steering Repair Tool");
console.log("=".repeat(40));

repairSteeringDir();
repairSteeringFiles();
repairAutoLearnedRules();
repairProfileState();
repairLaunchdAgent();

// If steering files were removed, regenerate
const mdFiles = existsSync(STEERING_DIR) ? readdirSync(STEERING_DIR).filter(f => f.endsWith(".md")) : [];
if (mdFiles.length === 0 || !mdFiles.includes("user-profile.md")) {
  regenerateProfile();
}

console.log("\n" + "=".repeat(40));
if (issues === 0) {
  console.log("✅ Everything looks healthy. No repairs needed.");
} else {
  console.log(`🔧 Found ${issues} issue(s), fixed ${fixed}.`);
  if (issues > fixed) {
    console.log("   Run with --force to reset corrupted state, or run 'npm run setup:macos' to reinstall.");
  }
}
console.log("");