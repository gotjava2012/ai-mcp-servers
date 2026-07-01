// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const { SNOW_INSTANCE_URL, SNOW_USERNAME, SNOW_PASSWORD, SNOW_CLIENT_ID, SNOW_CLIENT_SECRET } = process.env;

const useBasicAuth = !!(SNOW_USERNAME && SNOW_PASSWORD);
const useOAuth = !!(SNOW_CLIENT_ID && SNOW_CLIENT_SECRET);

if (!SNOW_INSTANCE_URL || (!useBasicAuth && !useOAuth)) {
  console.error("Missing env vars: SNOW_INSTANCE_URL + either (SNOW_USERNAME, SNOW_PASSWORD) or (SNOW_CLIENT_ID, SNOW_CLIENT_SECRET)");
  process.exit(1);
}

const BASE = SNOW_INSTANCE_URL.replace(/\/$/, "");

// --- OAuth token cache ---
let tokenCache = { token: null, expiry: 0 };

async function getOAuthToken() {
  if (!SNOW_CLIENT_ID || !SNOW_CLIENT_SECRET) {
    throw new Error("OAuth credentials not configured: SNOW_CLIENT_ID and SNOW_CLIENT_SECRET are required");
  }
  if (tokenCache.token && Date.now() < tokenCache.expiry) return tokenCache.token;
  const res = await fetch(`${BASE}/oauth_token.do`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: SNOW_CLIENT_ID, client_secret: SNOW_CLIENT_SECRET }),
  });
  let data;
  try { data = await res.json(); } catch (e) {
    throw new Error(`OAuth token response was not valid JSON (HTTP ${res.status})`);
  }
  if (!res.ok || data.error) throw new Error(`OAuth token request failed (HTTP ${res.status}). Check SNOW_CLIENT_ID and SNOW_CLIENT_SECRET.`);
  if (!data.access_token || !data.expires_in) throw new Error("OAuth response missing access_token or expires_in");
  tokenCache = { token: data.access_token, expiry: Date.now() + (data.expires_in - 60) * 1000 };
  return tokenCache.token;
}

async function getAuthHeader() {
  if (useBasicAuth) return "Basic " + Buffer.from(`${SNOW_USERNAME}:${SNOW_PASSWORD}`).toString("base64");
  const token = await getOAuthToken();
  return `Bearer ${token}`;
}

async function snow(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: await getAuthHeader(), "Content-Type": "application/json", Accept: "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${text}`);
  return text ? JSON.parse(text) : {};
}
function reply(data) {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

const server = new McpServer({ name: "servicenow", version: "1.0.0" });

// ── Search records in any table ──
server.tool(
  "snow_search",
  "Search records in a ServiceNow table using encoded query syntax",
  {
    table: z.string().describe("Table name, e.g. incident, change_request, cmdb_ci"),
    query: z.string().describe("Encoded query string, e.g. active=true^priority=1"),
    fields: z.string().optional().describe("Comma-separated fields to return"),
    limit: z.number().optional().describe("Max records to return (default 10)"),
  },
  async ({ table, query, fields, limit }) => {
    const params = new URLSearchParams({ sysparm_query: query, sysparm_limit: String(limit || 10) });
    if (fields) params.set("sysparm_fields", fields);
    const data = await snow("GET", `/api/now/table/${table}?${params}`);
    return reply(data.result);
  }
);

// ── Get a single record by sys_id or number ──
server.tool(
  "snow_get_record",
  "Get a single record from a ServiceNow table by sys_id",
  {
    table: z.string().describe("Table name"),
    sys_id: z.string().describe("The sys_id of the record"),
    fields: z.string().optional().describe("Comma-separated fields to return"),
  },
  async ({ table, sys_id, fields }) => {
    const params = fields ? `?sysparm_fields=${fields}` : "";
    const data = await snow("GET", `/api/now/table/${table}/${sys_id}${params}`);
    return reply(data.result);
  }
);

// ── Get incident by number ──
server.tool(
  "snow_get_incident",
  "Get an incident by its number (e.g. INC0012345)",
  {
    number: z.string().describe("Incident number, e.g. INC0012345"),
    fields: z.string().optional().describe("Comma-separated fields to return"),
  },
  async ({ number, fields }) => {
    const params = new URLSearchParams({ sysparm_query: `number=${number}`, sysparm_limit: "1" });
    if (fields) params.set("sysparm_fields", fields);
    const data = await snow("GET", `/api/now/table/incident?${params}`);
    return reply(data.result?.[0] || `No incident found with number ${number}`);
  }
);

// ── Create incident ──
server.tool(
  "snow_create_incident",
  "Create a new incident in ServiceNow",
  {
    short_description: z.string().describe("Short description of the incident"),
    description: z.string().optional().describe("Detailed description"),
    urgency: z.string().optional().describe("1=High, 2=Medium, 3=Low"),
    impact: z.string().optional().describe("1=High, 2=Medium, 3=Low"),
    assignment_group: z.string().optional().describe("Assignment group name or sys_id"),
    caller_id: z.string().optional().describe("Caller user name or sys_id"),
    category: z.string().optional().describe("Category"),
  },
  async (params) => {
    const data = await snow("POST", "/api/now/table/incident", params);
    const r = data.result;
    return reply(`Incident created: ${r.number} (sys_id: ${r.sys_id})`);
  }
);

// ── Update a record ──
server.tool(
  "snow_update_record",
  "Update fields on a ServiceNow record",
  {
    table: z.string().describe("Table name"),
    sys_id: z.string().describe("The sys_id of the record to update"),
    fields: z.record(z.string()).describe("Key-value pairs of fields to update"),
  },
  async ({ table, sys_id, fields }) => {
    const data = await snow("PATCH", `/api/now/table/${table}/${sys_id}`, fields);
    return reply(data.result);
  }
);

// ── Add a comment or work note to an incident ──
server.tool(
  "snow_add_comment",
  "Add a comment or work note to an incident",
  {
    number: z.string().describe("Incident number, e.g. INC0012345"),
    comment: z.string().describe("The comment text"),
    work_note: z.boolean().optional().describe("If true, adds as work note instead of customer-visible comment"),
  },
  async ({ number, comment, work_note }) => {
    const q = new URLSearchParams({ sysparm_query: `number=${number}`, sysparm_limit: "1", sysparm_fields: "sys_id" });
    const lookup = await snow("GET", `/api/now/table/incident?${q}`);
    const rec = lookup.result?.[0];
    if (!rec) return reply(`No incident found: ${number}`);
    const field = work_note ? "work_notes" : "comments";
    const data = await snow("PATCH", `/api/now/table/incident/${rec.sys_id}`, { [field]: comment });
    return reply(`${work_note ? "Work note" : "Comment"} added to ${number}`);
  }
);

// ── Resolve or close an incident ──
server.tool(
  "snow_resolve_incident",
  "Resolve an incident with a resolution note",
  {
    number: z.string().describe("Incident number"),
    close_code: z.string().optional().describe("Close code, e.g. Solved (Work Around), Solved (Permanently)"),
    close_notes: z.string().describe("Resolution notes"),
  },
  async ({ number, close_code, close_notes }) => {
    const q = new URLSearchParams({ sysparm_query: `number=${number}`, sysparm_limit: "1", sysparm_fields: "sys_id" });
    const lookup = await snow("GET", `/api/now/table/incident?${q}`);
    const rec = lookup.result?.[0];
    if (!rec) return reply(`No incident found: ${number}`);
    const body = { incident_state: "6", close_code: close_code || "Solved (Permanently)", close_notes };
    const data = await snow("PATCH", `/api/now/table/incident/${rec.sys_id}`, body);
    return reply(`Incident ${number} resolved`);
  }
);

// ── Create change request ──
server.tool(
  "snow_create_change",
  "Create a new change request in ServiceNow",
  {
    short_description: z.string().describe("Short description of the change"),
    description: z.string().optional().describe("Detailed description of the change"),
    type: z.enum(["normal", "standard", "emergency"]).optional().describe("Change type (default: normal)"),
    priority: z.string().optional().describe("1=Critical, 2=High, 3=Moderate, 4=Low"),
    risk: z.string().optional().describe("1=Very High, 2=High, 3=Moderate, 4=Low"),
    impact: z.string().optional().describe("1=Extensive, 2=Significant, 3=Moderate, 4=Minor"),
    assignment_group: z.string().optional().describe("Assignment group sys_id or name"),
    assigned_to: z.string().optional().describe("Assigned user sys_id"),
    cmdb_ci: z.string().optional().describe("Configuration item sys_id"),
    business_service: z.string().optional().describe("Business service sys_id"),
    implementation_plan: z.string().optional().describe("Implementation plan details"),
    backout_plan: z.string().optional().describe("Backout/rollback plan"),
    test_plan: z.string().optional().describe("Test plan details"),
    u_communication_plan: z.string().optional().describe("Communication plan"),
    u_security_review: z.string().optional().describe("Security review details (Veracode link, etc.)"),
    u_validation_plan: z.string().optional().describe("Post-deployment validation plan"),
    u_monitoring_and_alerting: z.string().optional().describe("Monitoring and alerting details"),
    u_link_to_jira_story: z.string().optional().describe("Link to Jira story"),
    u_project: z.string().optional().describe("Project name"),
    u_developer: z.string().optional().describe("Developer sys_id"),
    u_production_verification_contact: z.string().optional().describe("Production verification contact sys_id"),
    u_qa_review: z.string().optional().describe("QA review details"),
    u_work_type: z.string().optional().describe("Work type (e.g. defect, new_feature, tech_debt)"),
    justification: z.string().optional().describe("Justification for the change (especially for emergency)"),
    start_date: z.string().optional().describe("Planned start date (ISO format)"),
    end_date: z.string().optional().describe("Planned end date (ISO format)"),
  },
  async (params) => {
    const body = { ...params };
    const data = await snow("POST", "/api/now/table/change_request", body);
    const r = data.result;
    return reply(`Change request created: ${r.number} (sys_id: ${r.sys_id}, type: ${r.type}, state: ${r.state})`);
  }
);

// ── Search change requests ──
server.tool(
  "snow_search_changes",
  "Search change requests",
  {
    query: z.string().optional().describe("Encoded query, e.g. state=implement^type=normal"),
    limit: z.number().optional().describe("Max records (default 10)"),
  },
  async ({ query, limit }) => {
    const params = new URLSearchParams({ sysparm_query: query || "active=true", sysparm_limit: String(limit || 10) });
    const data = await snow("GET", `/api/now/table/change_request?${params}`);
    return reply(data.result);
  }
);

// ── Search CMDB CIs ──
server.tool(
  "snow_search_cmdb",
  "Search CMDB configuration items",
  {
    query: z.string().describe("Encoded query, e.g. nameLIKEscorezilla^operational_status=1"),
    ci_class: z.string().optional().describe("CI class table (default cmdb_ci)"),
    fields: z.string().optional().describe("Comma-separated fields"),
    limit: z.number().optional().describe("Max records (default 10)"),
  },
  async ({ query, ci_class, fields, limit }) => {
    const table = ci_class || "cmdb_ci";
    const params = new URLSearchParams({ sysparm_query: query, sysparm_limit: String(limit || 10) });
    if (fields) params.set("sysparm_fields", fields);
    const data = await snow("GET", `/api/now/table/${table}?${params}`);
    return reply(data.result);
  }
);

// ── Get user by username or email ──
server.tool(
  "snow_get_user",
  "Look up a ServiceNow user by username or email",
  {
    username: z.string().optional().describe("User name"),
    email: z.string().optional().describe("Email address"),
  },
  async ({ username, email }) => {
    const q = username ? `user_name=${username}` : `email=${email}`;
    const params = new URLSearchParams({ sysparm_query: q, sysparm_limit: "1" });
    const data = await snow("GET", `/api/now/table/sys_user?${params}`);
    return reply(data.result?.[0] || "User not found");
  }
);

// ── List assignment groups ──
server.tool(
  "snow_list_groups",
  "Search for assignment groups by name",
  {
    name: z.string().describe("Group name or partial name to search"),
    limit: z.number().optional().describe("Max results (default 10)"),
  },
  async ({ name, limit }) => {
    const params = new URLSearchParams({
      sysparm_query: `nameLIKE${name}^active=true`,
      sysparm_fields: "sys_id,name,description,manager",
      sysparm_limit: String(limit || 10),
    });
    const data = await snow("GET", `/api/now/table/sys_user_group?${params}`);
    return reply(data.result);
  }
);

await server.connect(new StdioServerTransport());