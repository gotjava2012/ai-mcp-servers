// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * HTTP Transport for MCP Gateway
 * 
 * Exposes the same tool-calling pipeline as the stdio gateway over HTTP.
 * Enables team-shared access without per-user local installation.
 * 
 * Usage:
 *   node gateway/dist/http-server.js [config-path] [--port=3100]
 * 
 * Endpoints:
 *   GET  /health              - Gateway health + server statuses
 *   GET  /tools               - List all available tools
 *   POST /tools/:toolName     - Call a tool (JSON body = arguments)
 *   GET  /status              - Server stats (calls, errors, uptime)
 */

import { createServer, IncomingMessage, ServerResponse } from "http";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import os from "os";

// Re-use gateway internals — import the compiled gateway module
// We'll bootstrap the same child servers and middleware pipeline
const args = process.argv.slice(2);
const portArg = args.find(a => a.startsWith("--port="));
const PORT = portArg ? parseInt(portArg.split("=")[1]) : parseInt(process.env.MCP_HTTP_PORT || "3100");
const AUTH_TOKEN = process.env.MCP_HTTP_TOKEN || "";

// ---- Gateway bootstrap (same as stdio gateway minus the MCP server) ----

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execSync } from "child_process";

interface ServerConfig {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  toolPrefix?: string;
  lazy?: boolean;
  tools?: any[];
}

interface ChildServer {
  config: ServerConfig;
  client: Client | null;
  tools: any[];
  healthy: boolean;
  lazy: boolean;
  spawning?: Promise<boolean>;
  circuit: { failures: number; lastFailure: number };
}

interface Route {
  child: ChildServer;
  originalName: string;
}

const routeMap = new Map<string, Route>();
const children: ChildServer[] = [];
let allTools: any[] = [];
let startTime = Date.now();
let callCount = 0;
let errorCount = 0;

// Load config
const configPath = args.find(a => !a.startsWith("--")) || resolve(process.cwd(), "mcp-gateway.json");
if (!existsSync(configPath)) {
  process.stderr.write(`[http] Config not found: ${configPath}\n`);
  process.exit(1);
}

const configRaw = JSON.parse(readFileSync(configPath, "utf-8"));
const configs: ServerConfig[] = Array.isArray(configRaw) ? configRaw : configRaw.servers;

async function connectChild(config: ServerConfig): Promise<{ client: Client; tools: any[] }> {
  const env = { ...process.env, ...config.env };
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args || [],
    env: env as Record<string, string>,
    cwd: resolve(configPath, ".."),
  });

  const client = new Client({ name: `http-gateway->${config.name}`, version: "1.0.0" }, {});
  await client.connect(transport);
  const response = await client.listTools();
  return { client, tools: response.tools || [] };
}

async function bootstrap() {
  process.stderr.write(`[http] Bootstrapping ${configs.length} servers...\n`);

  for (const config of configs) {
    const child: ChildServer = {
      config,
      client: null,
      tools: [],
      healthy: false,
      lazy: config.lazy ?? false,
      circuit: { failures: 0, lastFailure: 0 },
    };
    children.push(child);

    if (child.lazy) {
      // Register stubs for lazy servers
      const stubs = config.tools || [];
      for (const stub of stubs) {
        const toolName = (config.toolPrefix ?? "") + stub.name;
        routeMap.set(toolName, { child, originalName: stub.name });
        allTools.push({ ...stub, name: toolName });
      }
      process.stderr.write(`[http] Registered ${config.name} (lazy): ${stubs.length} tools\n`);
    } else {
      try {
        const { client, tools } = await connectChild(config);
        child.client = client;
        child.tools = tools;
        child.healthy = true;

        for (const tool of tools) {
          const toolName = (config.toolPrefix ?? "") + tool.name;
          routeMap.set(toolName, { child, originalName: tool.name });
          allTools.push({ ...tool, name: toolName });
        }
        process.stderr.write(`[http] Connected ${config.name}: ${tools.length} tools\n`);
      } catch (err: any) {
        process.stderr.write(`[http] Failed ${config.name}: ${err.message}\n`);
      }
    }
  }

  process.stderr.write(`[http] Ready: ${allTools.length} tools from ${children.filter(c => c.healthy || c.lazy).length}/${children.length} servers\n`);
}

// ---- Langfuse Tracing (optional — install `langfuse` package to enable) ----

let langfuse: any = null;
(async () => {
  try {
    if (process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY) {
      const modName = "langfuse";
      const mod = await import(modName).catch(() => null);
      if (mod?.Langfuse) {
        langfuse = new mod.Langfuse({
          publicKey: process.env.LANGFUSE_PUBLIC_KEY,
          secretKey: process.env.LANGFUSE_SECRET_KEY,
          baseUrl: process.env.LANGFUSE_BASE_URL || "http://localhost:3030",
        });
        process.stderr.write(`[http] Langfuse tracing enabled\n`);
      }
    }
  } catch { /* langfuse not installed — tracing disabled */ }
})();

// ---- HTTP Server ----

function parseBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, data: any) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function checkAuth(req: IncomingMessage): boolean {
  if (!AUTH_TOKEN) return true; // No auth configured = open
  const header = req.headers.authorization || "";
  return header === `Bearer ${AUTH_TOKEN}`;
}

async function callTool(toolName: string, args: Record<string, unknown>): Promise<{ result: any; error?: string }> {
  const route = routeMap.get(toolName);
  if (!route) return { result: null, error: `Unknown tool: ${toolName}` };

  // Lazy spawn
  if (route.child.lazy && !route.child.client) {
    try {
      const { client, tools } = await connectChild(route.child.config);
      route.child.client = client;
      route.child.tools = tools;
      route.child.healthy = true;
      route.child.lazy = false;
    } catch (err: any) {
      return { result: null, error: `Server ${route.child.config.name} failed to start: ${err.message}` };
    }
  }

  // Circuit breaker
  if (route.child.circuit.failures >= 5) {
    const elapsed = Date.now() - route.child.circuit.lastFailure;
    if (elapsed < 120000) {
      return { result: null, error: `Circuit open for ${route.child.config.name}. Retry in ${Math.round((120000 - elapsed) / 1000)}s.` };
    }
    route.child.circuit.failures = 0; // Half-open: allow retry
  }

  try {
    const response = await route.child.client!.callTool({
      name: route.originalName,
      arguments: args,
    });
    route.child.circuit.failures = 0;
    callCount++;
    return { result: response };
  } catch (err: any) {
    route.child.circuit.failures++;
    route.child.circuit.lastFailure = Date.now();
    errorCount++;
    return { result: null, error: err.message };
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  const path = url.pathname;

  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  // Auth check (skip for health)
  if (path !== "/health" && !checkAuth(req)) {
    return json(res, 401, { error: "Unauthorized. Set Authorization: Bearer <MCP_HTTP_TOKEN>" });
  }

  try {
    // GET /health
    if (path === "/health" && req.method === "GET") {
      return json(res, 200, {
        status: "UP",
        uptime: Math.round((Date.now() - startTime) / 1000),
        servers: children.map(c => ({
          name: c.config.name,
          healthy: c.healthy,
          lazy: c.lazy,
          tools: c.tools.length,
          circuitOpen: c.circuit.failures >= 5,
        })),
        totalTools: allTools.length,
        calls: callCount,
        errors: errorCount,
      });
    }

    // GET /tools
    if (path === "/tools" && req.method === "GET") {
      return json(res, 200, {
        count: allTools.length,
        tools: allTools.map(t => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });
    }

    // POST /tools/:toolName
    if (path.startsWith("/tools/") && req.method === "POST") {
      const toolName = decodeURIComponent(path.slice("/tools/".length));
      const body = await parseBody(req);

      // Langfuse trace
      const trace = langfuse?.trace({ name: toolName, input: body, metadata: { source: "http" } });
      const span = trace?.span({ name: "tool_execution", input: body });

      const start = Date.now();
      const { result, error } = await callTool(toolName, body);
      const durationMs = Date.now() - start;

      if (error) {
        span?.end({ output: { error }, level: "ERROR" });
        trace?.update({ output: { error }, metadata: { durationMs } });
        return json(res, 502, { error, tool: toolName });
      }

      span?.end({ output: result });
      trace?.update({ output: result, metadata: { durationMs } });
      return json(res, 200, result);
    }

    // GET /status
    if (path === "/status" && req.method === "GET") {
      return json(res, 200, {
        uptime: Math.round((Date.now() - startTime) / 1000),
        calls: callCount,
        errors: errorCount,
        servers: children.map(c => ({
          name: c.config.name,
          healthy: c.healthy,
          tools: c.tools.length,
          failures: c.circuit.failures,
        })),
      });
    }

    json(res, 404, { error: "Not found. Endpoints: GET /health, GET /tools, POST /tools/:name, GET /status" });
  } catch (err: any) {
    json(res, 500, { error: err.message });
  }
});

// Start
bootstrap().then(() => {
  server.listen(PORT, () => {
    process.stderr.write(`[http] MCP Gateway HTTP server listening on port ${PORT}\n`);
    process.stderr.write(`[http] Auth: ${AUTH_TOKEN ? "enabled (MCP_HTTP_TOKEN)" : "disabled (set MCP_HTTP_TOKEN to secure)"}\n`);
  });
});

// Graceful shutdown
process.on("SIGTERM", () => { server.close(); process.exit(0); });
process.on("SIGINT", () => { server.close(); process.exit(0); });