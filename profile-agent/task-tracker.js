// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Task Tracker — Tracks active monitoring tasks and auto-cleans expired ones.
 * 
 * Usage:
 *   node task-tracker.js add "description" [--ttl 24h] [--success-check "command"]
 *   node task-tracker.js list
 *   node task-tracker.js check   (runs success checks, expires old tasks)
 *   node task-tracker.js clean
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { execSync } from "child_process";

const STATE_DIR = join(homedir(), ".ai-mcp-servers");
const TASKS_PATH = join(STATE_DIR, "active-tasks.json");
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function loadTasks() {
  if (!existsSync(TASKS_PATH)) return [];
  return JSON.parse(readFileSync(TASKS_PATH, "utf-8"));
}

function saveTasks(tasks) {
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(TASKS_PATH, JSON.stringify(tasks, null, 2));
}

function parseTTL(ttlStr) {
  const match = ttlStr.match(/^(\d+)(h|m|d)$/);
  if (!match) return DEFAULT_TTL_MS;
  const val = parseInt(match[1]);
  const unit = match[2];
  if (unit === "h") return val * 60 * 60 * 1000;
  if (unit === "m") return val * 60 * 1000;
  if (unit === "d") return val * 24 * 60 * 60 * 1000;
  return DEFAULT_TTL_MS;
}

function addTask(description, ttl, successCheck) {
  const tasks = loadTasks();
  const task = {
    id: Date.now().toString(36),
    description,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + ttl).toISOString(),
    successCheck: successCheck || null,
    status: "active",
  };
  tasks.push(task);
  saveTasks(tasks);
  console.log(`[task-tracker] Added: ${task.id} — ${description} (expires: ${task.expiresAt})`);
}

function checkTasks() {
  const tasks = loadTasks();
  const now = Date.now();
  let changed = false;

  for (const task of tasks) {
    if (task.status !== "active") continue;

    // Check TTL expiry
    if (new Date(task.expiresAt).getTime() <= now) {
      task.status = "expired";
      task.completedAt = new Date().toISOString();
      task.reason = "TTL expired (24h)";
      console.log(`[task-tracker] Expired: ${task.id} — ${task.description}`);
      changed = true;
      continue;
    }

    // Run success check if defined
    if (task.successCheck) {
      try {
        const result = execSync(task.successCheck, { timeout: 15000, encoding: "utf-8" }).trim();
        if (result === "true" || result === "200" || result === "HEALTHY" || result === "Succeeded") {
          task.status = "completed";
          task.completedAt = new Date().toISOString();
          task.reason = `Success check passed: ${result}`;
          console.log(`[task-tracker] Completed: ${task.id} — ${task.description}`);
          changed = true;
        }
      } catch {
        // Check failed — task still active
      }
    }
  }

  if (changed) saveTasks(tasks);
  return tasks;
}

function listTasks() {
  const tasks = loadTasks();
  const active = tasks.filter((t) => t.status === "active");
  const completed = tasks.filter((t) => t.status !== "active");

  console.log(`\nActive tasks: ${active.length}`);
  for (const t of active) {
    const remaining = Math.round((new Date(t.expiresAt).getTime() - Date.now()) / (60 * 60 * 1000));
    console.log(`  [${t.id}] ${t.description} (${remaining}h remaining)`);
    if (t.successCheck) console.log(`    check: ${t.successCheck}`);
  }

  if (completed.length > 0) {
    console.log(`\nCompleted/Expired: ${completed.length}`);
    for (const t of completed.slice(-5)) {
      console.log(`  [${t.status}] ${t.description} — ${t.reason || ""}`);
    }
  }
}

function cleanTasks() {
  const tasks = loadTasks();
  const active = tasks.filter((t) => t.status === "active");
  const removed = tasks.length - active.length;
  saveTasks(active);
  console.log(`[task-tracker] Cleaned ${removed} inactive tasks. ${active.length} active remain.`);
}

// --- CLI ---
const [, , command, ...args] = process.argv;

switch (command) {
  case "add": {
    const description = args[0] || "Untitled task";
    const ttlIdx = args.indexOf("--ttl");
    const ttl = ttlIdx >= 0 ? parseTTL(args[ttlIdx + 1]) : DEFAULT_TTL_MS;
    const checkIdx = args.indexOf("--success-check");
    const successCheck = checkIdx >= 0 ? args[checkIdx + 1] : null;
    addTask(description, ttl, successCheck);
    break;
  }
  case "list":
    listTasks();
    break;
  case "check":
    checkTasks();
    listTasks();
    break;
  case "clean":
    cleanTasks();
    break;
  default:
    console.log("Usage: task-tracker.js [add|list|check|clean]");
}