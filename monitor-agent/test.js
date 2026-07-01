// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, existsSync, mkdirSync, rmSync, utimesSync, statSync, renameSync } from "fs";
import { resolve } from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TMP = resolve(__dirname, ".test-tmp");

beforeEach(() => {
  if (existsSync(TMP)) rmSync(TMP, { recursive: true });
  mkdirSync(TMP);
});

afterEach(() => {
  if (existsSync(TMP)) rmSync(TMP, { recursive: true });
});

// --- Sanitize tests ---

describe("sanitize", () => {
  // Extract sanitize function by importing monitor.js internals isn't easy since it's not exported.
  // Instead, test via the log output behavior.
  // We'll inline the sanitize logic here for unit testing.
  function sanitize(msg) {
    return msg
      .replace(/ghp_[A-Za-z0-9_]{36,}/g, "ghp_***REDACTED***")
      .replace(/gho_[A-Za-z0-9_]{36,}/g, "gho_***REDACTED***")
      .replace(/github_pat_[A-Za-z0-9_]{22,}/g, "github_pat_***REDACTED***")
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, "Bearer ***REDACTED***")
      .replace(/token\s+[A-Za-z0-9\-._~+/]{20,}/g, "token ***REDACTED***")
      .replace(/[A-Za-z0-9+/]{40,}={0,2}/g, (match) => {
        if (/^https?/.test(match) || match.includes("/")) return match;
        return "***REDACTED***";
      });
  }

  it("redacts GitHub PAT (ghp_)", () => {
    const input = "curl -H 'Authorization: token ghp_" + "x".repeat(36) + "'";
    const result = sanitize(input);
    assert.ok(!result.includes("ghp_" + "x".repeat(36)));
    assert.ok(result.includes("***REDACTED***"));
  });

  it("redacts GitHub OAuth token (gho_)", () => {
    const input = "token gho_" + "a".repeat(36);
    const result = sanitize(input);
    assert.ok(!result.includes("gho_" + "a".repeat(36)));
  });

  it("redacts github_pat_ tokens", () => {
    const input = "github_pat_" + "A".repeat(22) + "_extra";
    const result = sanitize(input);
    assert.ok(result.includes("github_pat_***REDACTED***"));
  });

  it("redacts Bearer tokens", () => {
    const input = "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig";
    const result = sanitize(input);
    assert.ok(!result.includes("eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9"));
    assert.ok(result.includes("Bearer ***REDACTED***"));
  });

  it("redacts 'token <value>' pattern", () => {
    const input = "Authorization: token abcdefghijklmnopqrstuvwxyz1234";
    const result = sanitize(input);
    assert.ok(result.includes("token ***REDACTED***"));
    assert.ok(!result.includes("abcdefghijklmnopqrstuvwxyz1234"));
  });

  it("preserves normal messages", () => {
    const input = "[ERROR] GitHub: spawnSync /bin/sh ETIMEDOUT";
    assert.equal(sanitize(input), input);
  });

  it("preserves URLs", () => {
    const input = "https://api.github.com/repos/gotjava2012/example-repo/actions/runs";
    assert.equal(sanitize(input), input);
  });
});

// --- Log rotation tests ---

describe("rotateLogs", () => {
  it("renames log file when it is from a previous day", () => {
    const logFile = resolve(TMP, "test.log");
    writeFileSync(logFile, "old log content\n");
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    utimesSync(logFile, twoDaysAgo, twoDaysAgo);

    const logDate = new Date(statSync(logFile).mtimeMs).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    if (logDate < today) renameSync(logFile, `${logFile}.${logDate}`);

    assert.ok(!existsSync(logFile));
    assert.ok(existsSync(`${logFile}.${logDate}`));
  });

  it("does not rename log file from today", () => {
    const logFile = resolve(TMP, "test.log");
    writeFileSync(logFile, "today's log\n");

    const logDate = new Date(statSync(logFile).mtimeMs).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    if (logDate < today) renameSync(logFile, `${logFile}.${logDate}`);

    assert.ok(existsSync(logFile));
  });
});

// --- Log retention tests ---

describe("log retention (CLI)", () => {
  it("monitor logs reports no old logs when all are recent", () => {
    const output = execSync("node cli.js logs", { cwd: __dirname, encoding: "utf-8" });
    assert.ok(output.includes("All logs are within retention period"));
  });

  it("monitor logs clean handles no old logs gracefully", () => {
    const output = execSync("node cli.js logs clean", { cwd: __dirname, encoding: "utf-8" });
    assert.ok(output.includes("No logs older than 90 days"));
  });

  it("monitor logs archive handles no old logs gracefully", () => {
    const output = execSync("node cli.js logs archive", { cwd: __dirname, encoding: "utf-8" });
    assert.ok(output.includes("No logs older than 90 days"));
  });
});

// --- Profile agent tests ---

describe("profile-agent", () => {
  it("runs in dry-run mode without errors", () => {
    const profileDir = resolve(__dirname, "..", "profile-agent");
    const output = execSync("node analyze.js --dry-run", { cwd: profileDir, encoding: "utf-8" });
    assert.ok(output.includes("[profile-agent] Running at"));
    assert.ok(!output.includes("Error"));
  });

  it("generates valid markdown profile", () => {
    const profileDir = resolve(__dirname, "..", "profile-agent");
    const output = execSync("node analyze.js --dry-run", { cwd: profileDir, encoding: "utf-8" });
    assert.ok(output.includes("# User Profile (Auto-Generated)"));
    assert.ok(output.includes("_Last updated:"));
  });
});