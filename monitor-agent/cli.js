// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * CLI for managing monitored tasks.
 * Usage:
 *   monitor add github --owner your-org --repo your-repo --branch development
 *   monitor add pipeline --pipeline AssessmentIntegrationScorezillaCIPipeline --profile shared
 *   monitor add jira --issue ENG02-5269
 *   monitor add confluence --page 149585978
 *   monitor add ecs --cluster AssessmentIntegrationCluster --service scorezilla-Blue
 *   monitor remove <id>
 *   monitor list
 *   monitor clear
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, unlinkSync, mkdirSync } from "fs";
import { dirname, resolve, basename } from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TASKS_FILE = resolve(__dirname, ".monitor-tasks.json");

function loadTasks() {
  if (!existsSync(TASKS_FILE)) return { tasks: [] };
  return JSON.parse(readFileSync(TASKS_FILE, "utf8"));
}

function saveTasks(data) {
  writeFileSync(TASKS_FILE, JSON.stringify(data, null, 2));
}

const [,, command, type, ...args] = process.argv;

function parseArgs(args) {
  const params = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/, "");
    params[key] = args[i + 1];
  }
  return params;
}

if (command === "add") {
  const params = parseArgs(args);
  const data = loadTasks();
  const id = `${type}-${Date.now()}`;
  data.tasks.push({ id, type, ...params });
  saveTasks(data);
  console.log(`Added: ${id} (${type})`);
  console.log(JSON.stringify(params, null, 2));

} else if (command === "remove") {
  const id = type;
  const data = loadTasks();
  data.tasks = data.tasks.filter(t => t.id !== id);
  saveTasks(data);
  console.log(`Removed: ${id}`);

} else if (command === "list") {
  const data = loadTasks();
  if (!data.tasks.length) {
    console.log("No monitored tasks.");
  } else {
    console.log(`Monitoring ${data.tasks.length} task(s):\n`);
    for (const t of data.tasks) {
      const details = Object.entries(t).filter(([k]) => !["id", "type"].includes(k)).map(([k,v]) => `${k}=${v}`).join(", ");
      console.log(`  [${t.id}] ${t.type}: ${details}`);
    }
  }

} else if (command === "clear") {
  saveTasks({ tasks: [] });
  console.log("All monitored tasks cleared.");

} else if (command === "interval") {
  const seconds = parseInt(type);
  if (!seconds || seconds < 10) {
    console.log("Usage: monitor interval <seconds> (minimum 10)");
  } else {
    const data = loadTasks();
    data.pollInterval = seconds;
    saveTasks(data);
    console.log(`Poll interval set to ${seconds}s. Restart the agent for changes to take effect.`);
  }

} else if (command === "sound") {
  const data = loadTasks();
  if (type === "off") {
    data.sound = false;
    saveTasks(data);
    console.log("Sound disabled.");
  } else if (type === "on") {
    data.sound = true;
    saveTasks(data);
    console.log("Sound enabled.");
  } else {
    console.log("Usage: monitor sound on|off");
  }

} else if (command === "logs") {
  const RETENTION_DAYS = 90;
  const ARCHIVE_DIR = resolve(__dirname, ".log-archive");
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;

  const logFiles = readdirSync(__dirname).filter(f => /\.log\.\d{4}-\d{2}-\d{2}$/.test(f));
  const oldLogs = logFiles.filter(f => statSync(resolve(__dirname, f)).mtimeMs < cutoff);

  if (type === "archive") {
    if (!oldLogs.length) { console.log("No logs older than 90 days."); process.exit(0); }
    if (!existsSync(ARCHIVE_DIR)) mkdirSync(ARCHIVE_DIR);
    const tarFile = resolve(ARCHIVE_DIR, `logs-${new Date().toISOString().slice(0, 10)}.tar.gz`);
    const paths = oldLogs.map(f => resolve(__dirname, f)).join(" ");
    execSync(`tar -czf "${tarFile}" ${paths}`);
    for (const f of oldLogs) unlinkSync(resolve(__dirname, f));
    console.log(`Archived ${oldLogs.length} log(s) to ${tarFile}`);

  } else if (type === "clean") {
    if (!oldLogs.length) { console.log("No logs older than 90 days."); process.exit(0); }
    for (const f of oldLogs) unlinkSync(resolve(__dirname, f));
    console.log(`Deleted ${oldLogs.length} log(s) older than 90 days.`);

  } else {
    console.log(`Log retention: ${RETENTION_DAYS} days\n`);
    console.log(`Total rotated logs: ${logFiles.length}`);
    console.log(`Logs older than 90 days: ${oldLogs.length}`);
    if (oldLogs.length) {
      console.log(`\nOld logs:`);
      for (const f of oldLogs) console.log(`  ${f}`);
      console.log(`\nRun 'monitor logs archive' to compress and archive them.`);
      console.log(`Run 'monitor logs clean' to delete them.`);
    } else {
      console.log("\nAll logs are within retention period. ✓");
    }
  }

} else {
  console.log(`Usage:
  monitor add github --owner <org> --repo <repo> [--branch <branch>]
  monitor add pipeline --pipeline <name> [--profile <aws-profile>]
  monitor add jira --issueKey <KEY>
  monitor add confluence --pageId <id>
  monitor add ecs --cluster <name> --service <name> [--profile <aws-profile>]
  monitor remove <id>
  monitor list
  monitor interval <seconds>   (default: 180, minimum: 10)
  monitor logs               Show log retention status
  monitor logs archive       Compress logs older than 90 days
  monitor logs clean         Delete logs older than 90 days
  monitor clear`);
}