// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Parse environments from DYNATRACE_ENVIRONMENTS JSON, individual env vars, or single env vars
let environments = {};

if (process.env.DYNATRACE_ENVIRONMENTS) {
  environments = JSON.parse(process.env.DYNATRACE_ENVIRONMENTS);
} else if (process.env.DYNATRACE_NONPROD_BASE_URL || process.env.DYNATRACE_PROD_BASE_URL) {
  if (process.env.DYNATRACE_NONPROD_BASE_URL && process.env.DYNATRACE_NONPROD_API_TOKEN) {
    environments.nonprod = {
      baseUrl: process.env.DYNATRACE_NONPROD_BASE_URL.replace(/\/+$/, ""),
      apiToken: process.env.DYNATRACE_NONPROD_API_TOKEN,
    };
  }
  if (process.env.DYNATRACE_PROD_BASE_URL && process.env.DYNATRACE_PROD_API_TOKEN) {
    environments.prod = {
      baseUrl: process.env.DYNATRACE_PROD_BASE_URL.replace(/\/+$/, ""),
      apiToken: process.env.DYNATRACE_PROD_API_TOKEN,
    };
  }
} else if (process.env.DYNATRACE_BASE_URL && process.env.DYNATRACE_API_TOKEN) {
  environments.default = {
    baseUrl: process.env.DYNATRACE_BASE_URL.replace(/\/+$/, ""),
    apiToken: process.env.DYNATRACE_API_TOKEN,
  };
}

const envNames = Object.keys(environments);
if (envNames.length === 0) {
  console.error("No Dynatrace environments configured. Set DYNATRACE_ENVIRONMENTS or DYNATRACE_BASE_URL/DYNATRACE_API_TOKEN.");
  process.exit(1);
}

const defaultEnv = envNames[0];

// OAuth2 config for Log API
const oauthConfig = {
  clientId: process.env.DYNATRACE_OAUTH_CLIENT_ID,
  clientSecret: process.env.DYNATRACE_OAUTH_CLIENT_SECRET,
  accountUrn: process.env.DYNATRACE_ACCOUNT_URN,
  tokenUrl: "https://sso.dynatrace.com/sso/oauth2/token",
};
const oauthEnabled = !!(oauthConfig.clientId && oauthConfig.clientSecret && oauthConfig.accountUrn);

let cachedOAuthToken = null;
let tokenExpiresAt = 0;

async function getOAuthToken() {
  if (cachedOAuthToken && Date.now() < tokenExpiresAt - 30000) return cachedOAuthToken;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: oauthConfig.clientId,
    client_secret: oauthConfig.clientSecret,
    scope: "storage:logs:read storage:events:read",
    resource: oauthConfig.accountUrn,
  });
  const res = await fetch(oauthConfig.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OAuth token request failed (HTTP ${res.status})`);
  }
  let data;
  try { data = await res.json(); } catch (e) {
    throw new Error(`OAuth token response was not valid JSON (HTTP ${res.status})`);
  }
  if (!data.access_token || !data.expires_in) throw new Error("OAuth response missing access_token or expires_in");
  cachedOAuthToken = data.access_token;
  tokenExpiresAt = Date.now() + (data.expires_in * 1000);
  return cachedOAuthToken;
}

function getEnv(name) {
  const env = environments[name || defaultEnv];
  if (!env) throw new Error(`Unknown environment "${name}". Available: ${envNames.join(", ")}`);
  return env;
}

async function dtFetch(envName, path, opts = {}) {
  const { baseUrl, apiToken } = getEnv(envName);
  const isLogApi = path.startsWith("/logs/");
  let authHeader;
  if (isLogApi && oauthEnabled) {
    const token = await getOAuthToken();
    authHeader = `Bearer ${token}`;
  } else {
    authHeader = `Api-Token ${apiToken}`;
  }
  const url = `${baseUrl}/api/v2${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
      ...opts.headers,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Dynatrace [${envName || defaultEnv}] ${res.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

const envSchema = z.string().optional().describe(`Dynatrace environment name: ${envNames.join(", ")} (default: ${defaultEnv})`);

const server = new McpServer({ name: "dynatrace", version: "2.0.0" });

// --- Problems ---

server.tool(
  "list_problems",
  "List problems observed by Dynatrace. Returns open problems by default.",
  {
    env: envSchema,
    from: z.string().optional().describe("Start of timeframe (ISO 8601 or relative like 'now-2h')"),
    to: z.string().optional().describe("End of timeframe"),
    status: z.enum(["OPEN", "CLOSED"]).optional(),
    problemSelector: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.status) qs.set("problemSelector", `status("${params.status}")`);
    if (params.problemSelector) qs.set("problemSelector", params.problemSelector);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/problems?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "get_problem",
  "Get details of a specific problem by its ID.",
  {
    env: envSchema,
    problemId: z.string().describe("The problem ID"),
  },
  async ({ env, problemId }) => {
    const data = await dtFetch(env, `/problems/${encodeURIComponent(problemId)}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "close_problem",
  "Close a problem with a closing message.",
  {
    env: envSchema,
    problemId: z.string(),
    message: z.string(),
  },
  async ({ env, problemId, message }) => {
    const data = await dtFetch(env, `/problems/${encodeURIComponent(problemId)}/close`, {
      method: "POST",
      body: JSON.stringify({ message }),
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Entities ---

server.tool(
  "list_entities",
  "List monitored entities (hosts, services, process groups, applications, etc.).",
  {
    env: envSchema,
    entitySelector: z.string().describe("Entity selector"),
    from: z.string().optional(),
    to: z.string().optional(),
    fields: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    qs.set("entitySelector", params.entitySelector);
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.fields) qs.set("fields", params.fields);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/entities?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "get_entity",
  "Get details of a specific monitored entity by its ID.",
  {
    env: envSchema,
    entityId: z.string(),
    fields: z.string().optional(),
  },
  async ({ env, entityId, fields }) => {
    const qs = new URLSearchParams();
    if (fields) qs.set("fields", fields);
    const data = await dtFetch(env, `/entities/${encodeURIComponent(entityId)}?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Metrics ---

server.tool(
  "list_metrics",
  "List available metric definitions.",
  {
    env: envSchema,
    text: z.string().optional(),
    metricSelector: z.string().optional(),
    fields: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.text) qs.set("text", params.text);
    if (params.metricSelector) qs.set("metricSelector", params.metricSelector);
    if (params.fields) qs.set("fields", params.fields);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/metrics?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "query_metrics",
  "Query metric data points.",
  {
    env: envSchema,
    metricSelector: z.string(),
    from: z.string().optional(),
    to: z.string().optional(),
    resolution: z.string().optional(),
    entitySelector: z.string().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    qs.set("metricSelector", params.metricSelector);
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.resolution) qs.set("resolution", params.resolution);
    if (params.entitySelector) qs.set("entitySelector", params.entitySelector);
    const data = await dtFetch(env, `/metrics/query?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Events ---

server.tool(
  "list_events",
  "List events observed by Dynatrace within a timeframe.",
  {
    env: envSchema,
    from: z.string().optional(),
    to: z.string().optional(),
    eventSelector: z.string().optional(),
    entitySelector: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.eventSelector) qs.set("eventSelector", params.eventSelector);
    if (params.entitySelector) qs.set("entitySelector", params.entitySelector);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/events?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Logs (Grail DQL with classic fallback) ---

async function grailQuery(envName, dql) {
  const { baseUrl } = getEnv(envName);
  if (!oauthEnabled) throw new Error("OAuth not configured. Grail log queries require DYNATRACE_OAUTH_CLIENT_ID, DYNATRACE_OAUTH_CLIENT_SECRET, and DYNATRACE_ACCOUNT_URN.");
  const token = await getOAuthToken();
  const appsUrl = baseUrl.replace(".live.dynatrace.com", ".apps.dynatrace.com");
  const grailPath = "/platform/storage/query/v1/query:execute";
  const urls = appsUrl !== baseUrl ? [`${appsUrl}${grailPath}`, `${baseUrl}${grailPath}`] : [`${baseUrl}${grailPath}`];
  let lastError = new Error("Grail query failed: no endpoints available");
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: dql, defaultTimeframeStart: "now-2h", defaultTimeframeEnd: "now" }),
      });
      const text = await res.text();
      if (!res.ok) { lastError = new Error(`Dynatrace Grail [${envName || defaultEnv}] ${res.status}: ${text}`); continue; }
      return text ? JSON.parse(text) : {};
    } catch (err) { lastError = err; continue; }
  }
  throw lastError;
}

server.tool(
  "search_logs",
  "Search log entries.",
  {
    env: envSchema,
    query: z.string(),
    from: z.string().optional(),
    to: z.string().optional(),
    limit: z.number().optional(),
    sort: z.enum(["timestamp", "-timestamp"]).optional(),
  },
  async ({ env, ...params }) => {
    const limit = params.limit || 20;
    const from = params.from || "now-2h";
    const to = params.to || "now";
    const sortDir = params.sort === "timestamp" ? "asc" : "desc";
    const sanitizedQuery = params.query ? params.query.trim() : "";

    // Build DQL — only raw DQL (starting with "fetch") passes through;
    // all other input is wrapped in contains() to prevent injection (CWE-943)
    let dql = `fetch logs, from:${from}, to:${to}`;
    if (sanitizedQuery) {
      // SECURITY NOTE: "fetch" prefix = intentional raw DQL from MCP caller (trusted boundary).
      // MCP callers are authenticated agents, not arbitrary user input.
      if (sanitizedQuery.startsWith("fetch")) {
        dql = sanitizedQuery;
      } else {
        const escaped = sanitizedQuery.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        dql += ` | filter contains(content, "${escaped}")`;
      }
    }
    dql += ` | sort timestamp ${sortDir}`;
    dql += ` | limit ${limit}`;

    try {
      const data = await grailQuery(env, dql);
      return { content: [{ type: "text", text: JSON.stringify({ _engine: "grail", _dql: dql, ...data }, null, 2) }] };
    } catch (grailErr) {
      const grailErrMsg = grailErr.message;
      try {
        const qs = new URLSearchParams();
        qs.set("query", sanitizedQuery || "");
        if (params.from) qs.set("from", params.from);
        if (params.to) qs.set("to", params.to);
        if (params.limit) qs.set("limit", String(params.limit));
        if (params.sort) qs.set("sort", params.sort);
        const data = await dtFetch(env, `/logs/search?${qs}`);
        return { content: [{ type: "text", text: JSON.stringify({ _engine: "classic_fallback", _grailError: grailErrMsg, ...data }, null, 2) }] };
      } catch (classicErr) {
        return { content: [{ type: "text", text: JSON.stringify({ _engine: "both_failed", _grailError: grailErrMsg, _classicError: classicErr.message }, null, 2) }] };
      }
    }
  },
);

// --- SLOs ---

server.tool(
  "list_slos",
  "List all Service Level Objectives.",
  {
    env: envSchema,
    from: z.string().optional(),
    to: z.string().optional(),
    pageSize: z.number().optional(),
    sloSelector: z.string().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    if (params.sloSelector) qs.set("sloSelector", params.sloSelector);
    const data = await dtFetch(env, `/slo?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Releases ---

server.tool(
  "list_releases",
  "List recent releases detected by Dynatrace.",
  {
    env: envSchema,
    from: z.string().optional(),
    to: z.string().optional(),
    releasesSelector: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.releasesSelector) qs.set("releasesSelector", params.releasesSelector);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/releases?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Audit Logs ---

server.tool(
  "list_audit_logs",
  "List audit log entries.",
  {
    env: envSchema,
    from: z.string().optional(),
    to: z.string().optional(),
    filter: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.filter) qs.set("filter", params.filter);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/auditlogs?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Security Vulnerabilities ---

server.tool(
  "list_vulnerabilities",
  "List security vulnerabilities.",
  {
    env: envSchema,
    vulnerabilitySelector: z.string().optional(),
    pageSize: z.number().optional(),
  },
  async ({ env, ...params }) => {
    const qs = new URLSearchParams();
    if (params.vulnerabilitySelector) qs.set("vulnerabilitySelector", params.vulnerabilitySelector);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const data = await dtFetch(env, `/securityProblems?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "get_vulnerability",
  "Get details of a specific security vulnerability.",
  {
    env: envSchema,
    id: z.string(),
    fields: z.string().optional(),
  },
  async ({ env, id, fields }) => {
    const qs = new URLSearchParams();
    if (fields) qs.set("fields", fields);
    const data = await dtFetch(env, `/securityProblems/${encodeURIComponent(id)}?${qs}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

await server.connect(new StdioServerTransport());