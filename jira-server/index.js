// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const { JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN } = process.env;
if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_API_TOKEN) {
  console.error("Missing required env vars: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN");
  process.exit(1);
}

const headers = {
  Authorization: `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString("base64")}`,
  Accept: "application/json",
  "Content-Type": "application/json",
};

async function jiraFetch(path, opts = {}) {
  const url = `${JIRA_BASE_URL.replace(/\/$/, "")}/rest/api/3${path}`;
  const res = await fetch(url, { headers, ...opts });
  const text = await res.text();
  if (!res.ok) throw new Error(`Jira ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

function reply(data) {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

function toAdf(text) {
  const paragraphs = text.split("\n").map((line) => ({
    type: "paragraph",
    content: line ? [{ type: "text", text: line }] : [{ type: "text", text: " " }],
  }));
  return { type: "doc", version: 1, content: paragraphs };
}

const server = new McpServer({ name: "jira", version: "2.0.0" });

// --- jira_search ---
server.tool(
  "jira_search",
  "Search Jira issues with JQL",
  { jql: z.string().describe("JQL query string"), maxResults: z.number().optional().default(20) },
  async ({ jql, maxResults }) => {
    const data = await jiraFetch("/search/jql", {
      method: "POST",
      body: JSON.stringify({ jql, maxResults, fields: ["summary", "status", "assignee", "issuetype", "priority"] }),
    });
    const issues = (data.issues || []).map((i) => ({
      key: i.key,
      summary: i.fields?.summary,
      status: i.fields?.status?.name,
      assignee: i.fields?.assignee?.displayName || "Unassigned",
      type: i.fields?.issuetype?.name,
      priority: i.fields?.priority?.name,
    }));
    return reply({ total: data.total ?? issues.length, issues });
  }
);

// --- jira_get_issue (now includes comments) ---
server.tool(
  "jira_get_issue",
  "Get full details of a Jira issue by key, including recent comments",
  { issueKey: z.string().describe("Issue key, e.g. PROJ-123") },
  async ({ issueKey }) => {
    const i = await jiraFetch(`/issue/${issueKey}?expand=renderedFields`);
    const comments = (i.fields.comment?.comments || []).slice(-5).map((c) => ({
      author: c.author?.displayName,
      created: c.created,
      body: typeof c.body === "string" ? c.body : c.body?.content?.map((b) => b.content?.map((t) => t.text).join("")).join("\n") || "",
    }));
    return reply({
      key: i.key,
      summary: i.fields.summary,
      status: i.fields.status?.name,
      assignee: i.fields.assignee?.displayName || "Unassigned",
      reporter: i.fields.reporter?.displayName,
      type: i.fields.issuetype?.name,
      priority: i.fields.priority?.name,
      labels: i.fields.labels,
      description: i.fields.description,
      epicLink: i.fields.customfield_10014 || i.fields.customfield_10008 || null,
      acceptanceCriteria: i.fields.customfield_10195 || null,
      created: i.fields.created,
      updated: i.fields.updated,
      comments,
    });
  }
);

// --- jira_create_issue (with custom fields support) ---
server.tool(
  "jira_create_issue",
  "Create a new Jira issue. Use customFields for instance-specific fields like Work Category, Epic Name, Epic Link, Story Points, etc.",
  {
    projectKey: z.string().describe("Project key, e.g. PROJ"),
    issueType: z.string().describe("Issue type: Story, Task, Bug, Epic, Sub-task"),
    summary: z.string().describe("Issue title"),
    description: z.string().optional().describe("Issue description (plain text)"),
    priority: z.string().optional().describe("Priority: Highest, High, Medium, Low, Lowest"),
    labels: z.array(z.string()).optional().describe("Labels to apply"),
    assignee: z.string().optional().describe("Assignee account ID"),
    parentKey: z.string().optional().describe("Parent issue key for sub-tasks"),
    customFields: z
      .record(z.any())
      .optional()
      .describe(
        "Custom fields as key-value pairs, e.g. {\"customfield_18000\": {\"value\": \"Development\"}, \"customfield_10014\": \"ENG02-4630\"}"
      ),
  },
  async ({ projectKey, issueType, summary, description, priority, labels, assignee, parentKey, customFields }) => {
    const fields = {
      project: { key: projectKey },
      issuetype: { name: issueType },
      summary,
    };
    if (description) fields.description = toAdf(description);
    if (priority) fields.priority = { name: priority };
    if (labels) fields.labels = labels;
    if (assignee) fields.assignee = { accountId: assignee };
    if (parentKey) fields.parent = { key: parentKey };
    if (customFields) Object.assign(fields, customFields);

    const data = await jiraFetch("/issue", { method: "POST", body: JSON.stringify({ fields }) });
    return reply({ created: data.key, self: data.self });
  }
);

// --- jira_update_issue ---
server.tool(
  "jira_update_issue",
  "Update fields on an existing Jira issue, including custom fields like Epic Link",
  {
    issueKey: z.string().describe("Issue key, e.g. PROJ-123"),
    summary: z.string().optional().describe("New summary"),
    description: z.string().optional().describe("New description (plain text)"),
    priority: z.string().optional().describe("New priority"),
    labels: z.array(z.string()).optional().describe("Replace labels"),
    assignee: z.string().optional().describe("Assignee account ID"),
    customFields: z
      .record(z.any())
      .optional()
      .describe("Custom fields as key-value pairs"),
  },
  async ({ issueKey, summary, description, priority, labels, assignee, customFields }) => {
    const fields = {};
    if (summary) fields.summary = summary;
    if (description) fields.description = toAdf(description);
    if (priority) fields.priority = { name: priority };
    if (labels) fields.labels = labels;
    if (assignee) fields.assignee = { accountId: assignee };
    if (customFields) Object.assign(fields, customFields);

    await jiraFetch(`/issue/${issueKey}`, { method: "PUT", body: JSON.stringify({ fields }) });
    return reply(`${issueKey} updated`);
  }
);

// --- jira_get_create_meta ---
server.tool(
  "jira_get_create_meta",
  "Get required and available fields for creating issues in a project, including custom field IDs and allowed values",
  {
    projectKey: z.string().describe("Project key, e.g. ENG02"),
    issueType: z.string().optional().describe("Issue type name to filter, e.g. Story"),
  },
  async ({ projectKey, issueType }) => {
    let path = `/issue/createmeta?projectKeys=${projectKey}&expand=projects.issuetypes.fields`;
    const data = await jiraFetch(path);
    const project = data.projects?.[0];
    if (!project) return reply(`Project ${projectKey} not found`);

    let types = project.issuetypes || [];
    if (issueType) types = types.filter((t) => t.name.toLowerCase() === issueType.toLowerCase());

    const result = types.map((t) => {
      const fields = {};
      for (const [key, val] of Object.entries(t.fields || {})) {
        fields[key] = {
          name: val.name,
          required: val.required,
          type: val.schema?.type,
          allowedValues: val.allowedValues?.slice(0, 10)?.map((v) => v.value || v.name || v.id),
        };
      }
      return { issueType: t.name, fields };
    });
    return reply(result);
  }
);

// --- jira_transition ---
server.tool(
  "jira_transition",
  "Transition a Jira issue to a new status",
  {
    issueKey: z.string().describe("Issue key, e.g. PROJ-123"),
    statusName: z.string().describe("Target status name, e.g. In Progress, Done, To Do"),
  },
  async ({ issueKey, statusName }) => {
    const { transitions } = await jiraFetch(`/issue/${issueKey}/transitions`);
    const match = transitions.find((t) => t.name.toLowerCase() === statusName.toLowerCase());
    if (!match) {
      const available = transitions.map((t) => t.name).join(", ");
      return reply(`Status "${statusName}" not available. Available transitions: ${available}`);
    }
    await jiraFetch(`/issue/${issueKey}/transitions`, {
      method: "POST",
      body: JSON.stringify({ transition: { id: match.id } }),
    });
    return reply(`${issueKey} transitioned to "${match.name}"`);
  }
);

// --- jira_add_comment ---
server.tool(
  "jira_add_comment",
  "Add a comment to a Jira issue",
  {
    issueKey: z.string().describe("Issue key, e.g. PROJ-123"),
    body: z.string().describe("Comment text"),
  },
  async ({ issueKey, body }) => {
    const adfBody = {
      body: {
        type: "doc",
        version: 1,
        content: body.split("\n").map((line) => ({
          type: "paragraph",
          content: line ? [{ type: "text", text: line }] : [{ type: "text", text: " " }],
        })),
      },
    };
    const data = await jiraFetch(`/issue/${issueKey}/comment`, {
      method: "POST",
      body: JSON.stringify(adfBody),
    });
    return reply({ commentId: data.id, issueKey });
  }
);

// --- jira_assign ---
server.tool(
  "jira_assign",
  "Assign a Jira issue to a user",
  {
    issueKey: z.string().describe("Issue key, e.g. PROJ-123"),
    accountId: z.string().describe("Atlassian account ID of the assignee (use jira_search_users to find)"),
  },
  async ({ issueKey, accountId }) => {
    await jiraFetch(`/issue/${issueKey}/assignee`, {
      method: "PUT",
      body: JSON.stringify({ accountId }),
    });
    return reply(`${issueKey} assigned to ${accountId}`);
  }
);

// --- jira_link_issues ---
server.tool(
  "jira_link_issues",
  "Create a link between two Jira issues (e.g. blocks, is blocked by, relates to)",
  {
    linkType: z.string().describe("Link type name: Blocks, is blocked by, Relates, Cloners, Duplicate"),
    inwardIssueKey: z.string().describe("Inward issue key (e.g. the blocker)"),
    outwardIssueKey: z.string().describe("Outward issue key (e.g. the blocked issue)"),
  },
  async ({ linkType, inwardIssueKey, outwardIssueKey }) => {
    await jiraFetch("/issueLink", {
      method: "POST",
      body: JSON.stringify({
        type: { name: linkType },
        inwardIssue: { key: inwardIssueKey },
        outwardIssue: { key: outwardIssueKey },
      }),
    });
    return reply(`Linked ${inwardIssueKey} —[${linkType}]→ ${outwardIssueKey}`);
  }
);

// --- jira_search_users ---
server.tool(
  "jira_search_users",
  "Search for Jira users by name or email to get their account ID",
  { query: z.string().describe("Name or email to search for") },
  async ({ query }) => {
    const users = await jiraFetch(`/user/search?query=${encodeURIComponent(query)}`);
    return reply(users.map((u) => ({ accountId: u.accountId, displayName: u.displayName, email: u.emailAddress })));
  }
);

// --- jira_list_projects ---
server.tool(
  "jira_list_projects",
  "List all accessible Jira projects",
  {},
  async () => {
    const data = await jiraFetch("/project/search?maxResults=50");
    return reply(data.values.map((p) => ({ key: p.key, name: p.name, id: p.id })));
  }
);

// --- jira_list_link_types ---
server.tool(
  "jira_list_link_types",
  "List available issue link types (Blocks, Relates, etc.)",
  {},
  async () => {
    const data = await jiraFetch("/issueLinkType");
    return reply(data.issueLinkTypes.map((t) => ({ name: t.name, inward: t.inward, outward: t.outward })));
  }
);

// --- jira_bulk_create ---
server.tool(
  "jira_bulk_create",
  "Create multiple Jira issues in one call (up to 50). Returns created keys or per-issue errors.",
  {
    issues: z
      .array(
        z.object({
          projectKey: z.string(),
          issueType: z.string(),
          summary: z.string(),
          description: z.string().optional(),
          priority: z.string().optional(),
          labels: z.array(z.string()).optional(),
          customFields: z.record(z.any()).optional(),
        })
      )
      .max(50)
      .describe("Array of issues to create"),
  },
  async ({ issues }) => {
    const issueUpdates = issues.map((issue) => {
      const fields = {
        project: { key: issue.projectKey },
        issuetype: { name: issue.issueType },
        summary: issue.summary,
      };
      if (issue.description) fields.description = issue.description;
      if (issue.priority) fields.priority = { name: issue.priority };
      if (issue.labels) fields.labels = issue.labels;
      if (issue.customFields) Object.assign(fields, issue.customFields);
      return { fields };
    });

    const data = await jiraFetch("/issue/bulk", {
      method: "POST",
      body: JSON.stringify({ issueUpdates }),
    });

    const created = (data.issues || []).map((i) => i.key);
    const errors = (data.errors || []).map((e, idx) => ({ index: idx, errors: e }));
    return reply({ created, errors, total: created.length });
  }
);

// --- Delete Issue ---

server.tool(
  "jira_delete_issue",
  "Delete a Jira issue by key. Use with caution — this is permanent.",
  {
    issueKey: z.string().describe("Issue key, e.g. PROJ-123"),
  },
  async ({ issueKey }) => {
    await jiraFetch(`/issue/${issueKey}`, { method: "DELETE" });
    return reply(`${issueKey} deleted`);
  }
);

// --- jira_log_work ---
server.tool(
  "jira_log_work",
  "Log time spent on a Jira issue. Use Jira time format: 1w 2d 3h 30m",
  {
    issueKey: z.string().describe("Issue key, e.g. PROJ-123"),
    timeSpent: z.string().describe("Time spent in Jira format: 1w, 2d, 4h, 30m (or combinations like 1h 30m)"),
    comment: z.string().optional().describe("Optional comment describing the work done"),
    started: z.string().optional().describe("When the work started (ISO 8601, e.g. 2026-05-28T09:00:00.000-0400). Defaults to now."),
  },
  async ({ issueKey, timeSpent, comment, started }) => {
    const body = { timeSpent };
    if (comment) body.comment = toAdf(comment);
    if (started) body.started = started;

    await jiraFetch(`/issue/${issueKey}/worklog`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return reply(`Logged ${timeSpent} on ${issueKey}`);
  }
);

await server.connect(new StdioServerTransport());