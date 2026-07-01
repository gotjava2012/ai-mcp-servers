// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Monitor Agent — polls external systems for state changes and sends macOS notifications.
 * Runs as a background LaunchAgent.
 */

import { execSync } from "child_process";
import { readFileSync, writeFileSync, existsSync, statSync, renameSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = resolve(__dirname, ".monitor-state.json");
const TASKS_FILE = resolve(__dirname, ".monitor-tasks.json");
const LOG_FILE = resolve(__dirname, ".monitor.log");
const DEFAULT_POLL_INTERVAL = 180_000; // 3 minutes
function getPollInterval() {
  const tasks = loadJSON(TASKS_FILE);
  return (tasks.pollInterval || 180) * 1000;
}

// --- Helpers ---

function rotateLogs() {
  if (!existsSync(LOG_FILE)) return;
  try {
    const stat = statSync(LOG_FILE);
    const logDate = new Date(stat.mtimeMs).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    if (logDate < today) {
      renameSync(LOG_FILE, `${LOG_FILE}.${logDate}`);
    }
  } catch {}
}

function sanitize(msg) {
  return msg
    .replace(/ghp_[A-Za-z0-9_]{36,}/g, "ghp_***REDACTED***")
    .replace(/gho_[A-Za-z0-9_]{36,}/g, "gho_***REDACTED***")
    .replace(/github_pat_[A-Za-z0-9_]{22,}/g, "github_pat_***REDACTED***")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, "Bearer ***REDACTED***")
    .replace(/token\s+[A-Za-z0-9\-._~+/]{20,}/g, "token ***REDACTED***")
    .replace(/[A-Za-z0-9+/]{40,}={0,2}/g, (match) => {
      // Only redact if it looks like a base64 secret (not a URL or path)
      if (/^https?/.test(match) || match.includes("/")) return match;
      return "***REDACTED***";
    });
}

function log(msg) {
  const line = `${new Date().toISOString()} ${sanitize(msg)}`;
  try { writeFileSync(LOG_FILE, line + "\n", { flag: "a" }); } catch {}
}

function notify(title, message) {
  try {
    const tasks = loadJSON(TASKS_FILE);
    const soundArg = tasks.sound !== false ? ' sound name "Glass"' : '';
    execSync(`osascript -e 'display notification "${message}" with title "${title}"${soundArg}'`);
  } catch {}
  log(`[NOTIFY] ${title}: ${message}`);
}

function loadJSON(path) {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8"));
}

function saveJSON(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2));
}

function env(key) {
  return process.env[key] || "";
}

function fetchJSON(url, headers = {}) {
  const cmd = `curl -s -H '${Object.entries(headers).map(([k,v]) => `${k}: ${v}`).join("' -H '")}' '${url}'`;
  const result = execSync(cmd, { encoding: "utf8", timeout: 30_000 });
  return JSON.parse(result);
}

function awsCLI(service, operation, params = {}, profile = "") {
  const profileArg = profile ? `--profile ${profile}` : "";
  const paramStr = Object.entries(params).map(([k, v]) => `${k} '${v}'`).join(" ");
  const cmd = `aws ${service} ${operation} ${paramStr} ${profileArg} --region us-west-2 --output json 2>/dev/null`;
  try {
    return JSON.parse(execSync(cmd, { encoding: "utf8", timeout: 30_000 }));
  } catch { return null; }
}

// --- Watchers ---

async function checkGitHubActions(task, state) {
  const { owner, repo, branch } = task;
  const token = env("GITHUB_TOKEN");
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs?branch=${branch || ""}&per_page=1`;
  const headers = { Authorization: `token ${token}`, "User-Agent": "monitor-agent" };
  try {
    const data = fetchJSON(url, headers);
    const run = data.workflow_runs?.[0];
    if (!run) return;
    const key = `gh:${owner}/${repo}:lastRun`;
    if (state[key] !== run.id && run.status === "completed") {
      state[key] = run.id;
      const icon = run.conclusion === "success" ? "✅" : "❌";
      notify(`${icon} ${repo}`, `${run.name}: ${run.conclusion}`);
    }
  } catch (e) { log(`[ERROR] GitHub: ${e.message}`); }
}

async function checkCodePipeline(task, state) {
  const { pipeline, profile } = task;
  try {
    const data = awsCLI("codepipeline", "get-pipeline-state", { "--name": pipeline }, profile || "shared");
    if (!data) return;
    for (const stage of data.stageStates || []) {
      const key = `pipeline:${pipeline}:${stage.stageName}`;
      const status = stage.latestExecution?.status;
      if (state[key] !== status && status) {
        const prev = state[key];
        state[key] = status;
        if (prev) notify(`Pipeline: ${pipeline}`, `${stage.stageName}: ${status}`);
      }
    }
  } catch (e) { log(`[ERROR] Pipeline: ${e.message}`); }
}

async function checkJira(task, state) {
  const { issueKey } = task;
  const baseUrl = env("JIRA_BASE_URL");
  const email = env("JIRA_EMAIL");
  const token = env("JIRA_API_TOKEN");
  const auth = Buffer.from(`${email}:${token}`).toString("base64");
  try {
    const data = fetchJSON(
      `${baseUrl}/rest/api/3/issue/${issueKey}?fields=status,comment`,
      { Authorization: `Basic ${auth}`, Accept: "application/json" }
    );
    const key = `jira:${issueKey}`;
    const status = data.fields?.status?.name;
    const commentCount = data.fields?.comment?.total || 0;
    const stateKey = `${status}:${commentCount}`;
    if (state[key] !== stateKey && state[key]) {
      state[key] = stateKey;
      notify(`Jira: ${issueKey}`, `Status: ${status}, Comments: ${commentCount}`);
    } else {
      state[key] = stateKey;
    }
  } catch (e) { log(`[ERROR] Jira: ${e.message}`); }
}

async function checkConfluence(task, state) {
  const { pageId } = task;
  const baseUrl = env("CONFLUENCE_BASE_URL");
  const email = env("CONFLUENCE_EMAIL");
  const token = env("CONFLUENCE_API_TOKEN");
  const auth = Buffer.from(`${email}:${token}`).toString("base64");
  try {
    const data = fetchJSON(
      `${baseUrl}/rest/api/content/${pageId}?expand=version`,
      { Authorization: `Basic ${auth}`, Accept: "application/json" }
    );
    const key = `confluence:${pageId}`;
    const version = data.version?.number;
    if (state[key] !== version && state[key]) {
      state[key] = version;
      notify("Confluence Updated", `${data.title} — version ${version}`);
    } else {
      state[key] = version;
    }
  } catch (e) { log(`[ERROR] Confluence: ${e.message}`); }
}

async function checkECS(task, state) {
  const { cluster, service, profile } = task;
  try {
    const data = awsCLI("ecs", "describe-services", {
      "--cluster": cluster,
      "--services": service
    }, profile || "");
    if (!data) return;
    const svc = data.services?.[0];
    if (!svc) return;
    const key = `ecs:${cluster}:${service}`;
    const running = svc.runningCount;
    const desired = svc.desiredCount;
    const status = `${running}/${desired}`;
    if (state[key] !== status && state[key]) {
      state[key] = status;
      const healthy = running === desired;
      notify(healthy ? "✅ ECS Healthy" : "⚠️ ECS Issue", `${service}: ${status} tasks`);
    } else {
      state[key] = status;
    }
  } catch (e) { log(`[ERROR] ECS: ${e.message}`); }
}

// --- Main Loop ---

const WATCHERS = {
  github: checkGitHubActions,
  pipeline: checkCodePipeline,
  jira: checkJira,
  confluence: checkConfluence,
  ecs: checkECS,
};

async function poll() {
  rotateLogs();
  const tasks = loadJSON(TASKS_FILE);
  const state = loadJSON(STATE_FILE);
  const taskList = tasks.tasks || [];

  for (const task of taskList) {
    const watcher = WATCHERS[task.type];
    if (watcher) await watcher(task, state);
  }

  saveJSON(STATE_FILE, state);
}

async function main() {
  const interval = getPollInterval();
  log(`[START] Polling every ${interval / 1000}s`);
  notify("Monitor Agent", `Started — polling every ${interval / 1000}s`);

  // Initial poll
  await poll();

  // Schedule
  setInterval(poll, interval);
}

main();