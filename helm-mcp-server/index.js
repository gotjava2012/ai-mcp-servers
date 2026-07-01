// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const HELM = process.env.HELM_PATH || "helm";
const KUBECONFIG = process.env.KUBECONFIG || undefined;

async function helm(args) {
  const env = { ...process.env };
  if (KUBECONFIG) env.KUBECONFIG = KUBECONFIG;
  try {
    const { stdout } = await exec(HELM, args, { env, timeout: 60000 });
    return stdout.trim();
  } catch (e) {
    throw new Error(e.stderr?.trim() || e.message);
  }
}

function text(t) {
  return { content: [{ type: "text", text: t }] };
}

const server = new McpServer({ name: "helm-mcp-server", version: "1.0.0" });

// --- List releases ---
server.tool(
  "helm_list",
  "List Helm releases. Optionally filter by namespace or show all namespaces.",
  { namespace: z.string().optional(), allNamespaces: z.boolean().optional() },
  async ({ namespace, allNamespaces }) => {
    const args = ["list", "-o", "json"];
    if (allNamespaces) args.push("--all-namespaces");
    else if (namespace) args.push("-n", namespace);
    return text(await helm(args));
  }
);

// --- Get release status ---
server.tool(
  "helm_status",
  "Get the status of a Helm release.",
  { release: z.string(), namespace: z.string().optional() },
  async ({ release, namespace }) => {
    const args = ["status", release, "-o", "json"];
    if (namespace) args.push("-n", namespace);
    return text(await helm(args));
  }
);

// --- Get release values ---
server.tool(
  "helm_get_values",
  "Get the values of a deployed Helm release.",
  { release: z.string(), namespace: z.string().optional(), all: z.boolean().optional() },
  async ({ release, namespace, all }) => {
    const args = ["get", "values", release, "-o", "json"];
    if (all) args.push("--all");
    if (namespace) args.push("-n", namespace);
    return text(await helm(args));
  }
);

// --- Get release history ---
server.tool(
  "helm_history",
  "Get the revision history of a Helm release.",
  { release: z.string(), namespace: z.string().optional() },
  async ({ release, namespace }) => {
    const args = ["history", release, "-o", "json"];
    if (namespace) args.push("-n", namespace);
    return text(await helm(args));
  }
);

// --- Search charts in repos ---
server.tool(
  "helm_search",
  "Search for Helm charts in added repositories.",
  { keyword: z.string(), versions: z.boolean().optional() },
  async ({ keyword, versions }) => {
    const args = ["search", "repo", keyword, "-o", "json"];
    if (versions) args.push("--versions");
    return text(await helm(args));
  }
);

// --- Show chart info ---
server.tool(
  "helm_show",
  "Show info about a chart (chart, values, readme, or all).",
  { chart: z.string(), subcommand: z.enum(["chart", "values", "readme", "all"]).optional() },
  async ({ chart, subcommand }) => {
    const sub = subcommand || "chart";
    return text(await helm(["show", sub, chart]));
  }
);

// --- List repos ---
server.tool(
  "helm_repo_list",
  "List configured Helm chart repositories.",
  {},
  async () => {
    return text(await helm(["repo", "list", "-o", "json"]));
  }
);

// --- Add repo ---
server.tool(
  "helm_repo_add",
  "Add a Helm chart repository.",
  { name: z.string(), url: z.string() },
  async ({ name, url }) => {
    return text(await helm(["repo", "add", name, url]));
  }
);

// --- Update repos ---
server.tool(
  "helm_repo_update",
  "Update all Helm chart repositories.",
  {},
  async () => {
    return text(await helm(["repo", "update"]));
  }
);

// --- Install chart ---
server.tool(
  "helm_install",
  "Install a Helm chart. Use with caution.",
  {
    release: z.string(),
    chart: z.string(),
    namespace: z.string().optional(),
    values: z.string().optional().describe("YAML values as a string"),
    set: z.array(z.string()).optional().describe("--set key=value pairs"),
    version: z.string().optional(),
    dryRun: z.boolean().optional(),
  },
  async ({ release, chart, namespace, values, set, version, dryRun }) => {
    const args = ["install", release, chart, "-o", "json"];
    if (namespace) args.push("-n", namespace, "--create-namespace");
    if (version) args.push("--version", version);
    if (dryRun) args.push("--dry-run");
    if (set) set.forEach((s) => args.push("--set", s));
    if (values) args.push("--values", "-");
    // For values passed as string, we'd need stdin — simplified to --set for now
    return text(await helm(args));
  }
);

// --- Upgrade release ---
server.tool(
  "helm_upgrade",
  "Upgrade a Helm release. Use with caution.",
  {
    release: z.string(),
    chart: z.string(),
    namespace: z.string().optional(),
    set: z.array(z.string()).optional(),
    version: z.string().optional(),
    dryRun: z.boolean().optional(),
    reuseValues: z.boolean().optional(),
  },
  async ({ release, chart, namespace, set, version, dryRun, reuseValues }) => {
    const args = ["upgrade", release, chart, "-o", "json"];
    if (namespace) args.push("-n", namespace);
    if (version) args.push("--version", version);
    if (dryRun) args.push("--dry-run");
    if (reuseValues) args.push("--reuse-values");
    if (set) set.forEach((s) => args.push("--set", s));
    return text(await helm(args));
  }
);

// --- Rollback release ---
server.tool(
  "helm_rollback",
  "Rollback a Helm release to a previous revision. Use with caution.",
  { release: z.string(), revision: z.number(), namespace: z.string().optional() },
  async ({ release, revision, namespace }) => {
    const args = ["rollback", release, String(revision)];
    if (namespace) args.push("-n", namespace);
    return text(await helm(args));
  }
);

// --- Uninstall release ---
server.tool(
  "helm_uninstall",
  "Uninstall a Helm release. Use with caution — this deletes resources.",
  { release: z.string(), namespace: z.string().optional(), dryRun: z.boolean().optional() },
  async ({ release, namespace, dryRun }) => {
    const args = ["uninstall", release];
    if (namespace) args.push("-n", namespace);
    if (dryRun) args.push("--dry-run");
    return text(await helm(args));
  }
);

// --- Template render ---
server.tool(
  "helm_template",
  "Render chart templates locally without installing.",
  {
    release: z.string(),
    chart: z.string(),
    namespace: z.string().optional(),
    set: z.array(z.string()).optional(),
    version: z.string().optional(),
  },
  async ({ release, chart, namespace, set, version }) => {
    const args = ["template", release, chart];
    if (namespace) args.push("-n", namespace);
    if (version) args.push("--version", version);
    if (set) set.forEach((s) => args.push("--set", s));
    return text(await helm(args));
  }
);

await server.connect(new StdioServerTransport());