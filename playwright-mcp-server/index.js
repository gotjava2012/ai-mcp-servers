// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access } from "node:fs/promises";
import { join } from "node:path";

const exec = promisify(execFile);
const NPXPATH = process.env.NPX_PATH || "npx";

async function runPlaywright(args, cwd, timeoutMs = 120000) {
  try {
    const { stdout, stderr } = await exec(NPXPATH, ["playwright", ...args], {
      cwd,
      timeout: timeoutMs,
      env: { ...process.env, FORCE_COLOR: "0" },
      maxBuffer: 10 * 1024 * 1024,
    });
    return (stdout + (stderr ? `\n${stderr}` : "")).trim();
  } catch (e) {
    const output = [e.stdout, e.stderr, e.message].filter(Boolean).join("\n").trim();
    throw new Error(output);
  }
}

async function validateProject(projectDir) {
  try {
    await access(join(projectDir, "playwright.config.ts"));
  } catch {
    try {
      await access(join(projectDir, "playwright.config.js"));
    } catch {
      throw new Error("No playwright.config.ts or playwright.config.js found in " + projectDir);
    }
  }
}

function text(t) {
  return { content: [{ type: "text", text: t }] };
}

const server = new McpServer({ name: "playwright-mcp-server", version: "1.0.0" });

// --- Run tests ---
server.tool(
  "playwright_test",
  "Run Playwright tests. Returns test results output.",
  {
    projectDir: z.string().describe("Absolute path to the project with playwright.config"),
    testFile: z.string().optional().describe("Specific test file or pattern to run"),
    grep: z.string().optional().describe("Filter tests by title regex"),
    project: z.string().optional().describe("Playwright project name (e.g. chromium, firefox, webkit)"),
    headed: z.boolean().optional().describe("Run in headed mode"),
    workers: z.number().optional().describe("Number of parallel workers"),
    retries: z.number().optional().describe("Number of retries for flaky tests"),
    timeout: z.number().optional().describe("Test timeout in milliseconds"),
  },
  async ({ projectDir, testFile, grep, project, headed, workers, retries, timeout }) => {
    await validateProject(projectDir);
    const args = ["test"];
    if (testFile) args.push(testFile);
    if (grep) args.push("--grep", grep);
    if (project) args.push("--project", project);
    if (headed) args.push("--headed");
    if (workers !== undefined) args.push("--workers", String(workers));
    if (retries !== undefined) args.push("--retries", String(retries));
    if (timeout !== undefined) args.push("--timeout", String(timeout));
    args.push("--reporter", "list");
    return text(await runPlaywright(args, projectDir));
  }
);

// --- List tests ---
server.tool(
  "playwright_list",
  "List all available Playwright tests without running them.",
  {
    projectDir: z.string().describe("Absolute path to the project with playwright.config"),
    testFile: z.string().optional().describe("Specific test file or pattern"),
    project: z.string().optional().describe("Playwright project name"),
  },
  async ({ projectDir, testFile, project }) => {
    await validateProject(projectDir);
    const args = ["test", "--list"];
    if (testFile) args.push(testFile);
    if (project) args.push("--project", project);
    return text(await runPlaywright(args, projectDir));
  }
);

// --- Show last test report ---
server.tool(
  "playwright_show_report",
  "Show the last HTML test report. Opens in browser.",
  {
    projectDir: z.string().describe("Absolute path to the project with playwright.config"),
  },
  async ({ projectDir }) => {
    await validateProject(projectDir);
    return text(await runPlaywright(["show-report", "--host", "0.0.0.0"], projectDir, 10000).catch(() =>
      "Report server started. Check your browser."
    ));
  }
);

// --- Install browsers ---
server.tool(
  "playwright_install",
  "Install Playwright browsers.",
  {
    browser: z.enum(["chromium", "firefox", "webkit", "all"]).optional().describe("Browser to install, defaults to all"),
  },
  async ({ browser }) => {
    const args = ["install"];
    if (browser && browser !== "all") args.push(browser);
    return text(await runPlaywright(args, process.cwd(), 300000));
  }
);

// --- Run codegen ---
server.tool(
  "playwright_codegen",
  "Generate test code by recording actions on a URL.",
  {
    url: z.string().describe("URL to open for recording"),
    outputFile: z.string().optional().describe("File path to save generated test"),
  },
  async ({ url, outputFile }) => {
    const args = ["codegen", url];
    if (outputFile) args.push("-o", outputFile);
    return text(await runPlaywright(args, process.cwd(), 300000).catch(() =>
      "Codegen session started. Record your actions in the browser."
    ));
  }
);

await server.connect(new StdioServerTransport());