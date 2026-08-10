#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, http, atlassianAuth } from "@ai-mcp/sdk";
const JIRA_BASE_URL = process.env.JIRA_BASE_URL || "";
class JiraServer extends SlyMcpServer {
    authHeader;
    constructor() {
        super({
            name: "jira",
            version: "3.0.0",
            requiredEnv: ["JIRA_API_TOKEN"],
        });
        this.authHeader = atlassianAuth("JIRA_EMAIL", "jira-api-token") || "";
        this.registerTools();
    }
    headers() {
        return {
            Authorization: this.authHeader,
            Accept: "application/json",
            "Content-Type": "application/json",
        };
    }
    async jiraFetch(path, opts = {}) {
        const url = `${JIRA_BASE_URL.replace(/\/$/, "")}/rest/api/3${path}`;
        const response = await http.get(url, this.headers());
        if (!response.ok)
            throw new Error(`Jira API ${response.status}: ${response.body.slice(0, 200)}`);
        return response.json();
    }
    async jiraPost(path, body) {
        const url = `${JIRA_BASE_URL.replace(/\/$/, "")}/rest/api/3${path}`;
        const response = await http.post(url, body, this.headers());
        if (!response.ok)
            throw new Error(`Jira API ${response.status}: ${response.body.slice(0, 200)}`);
        return response.json();
    }
    registerTools() {
        this.tool({
            name: "jira_search",
            description: "Search Jira issues using JQL",
            schema: {
                jql: z.string().describe("JQL query string"),
                maxResults: z.number().optional().describe("Max results (default 20)"),
            },
            handler: async ({ jql, maxResults }) => {
                const data = await this.jiraFetch(`/search/jql?jql=${encodeURIComponent(jql)}&maxResults=${maxResults || 20}&fields=summary,status,assignee,issuetype,priority,customfield_10032,customfield_10016`);
                return data.issues.map((i) => ({
                    key: i.key,
                    summary: i.fields.summary,
                    status: i.fields.status?.name,
                    assignee: i.fields.assignee?.displayName || "Unassigned",
                    type: i.fields.issuetype?.name,
                    storyPoints: i.fields.customfield_10032 ?? i.fields.customfield_10016 ?? null,
                }));
            },
        });
        this.tool({
            name: "jira_get_issue",
            description: "Get full details of a Jira issue by key",
            schema: {
                issueKey: z.string().describe("Issue key (e.g. ENG02-1234)"),
            },
            handler: async ({ issueKey }) => {
                const data = await this.jiraFetch(`/issue/${issueKey}`);
                return {
                    key: data.key,
                    summary: data.fields.summary,
                    status: data.fields.status?.name,
                    assignee: data.fields.assignee?.displayName || "Unassigned",
                    reporter: data.fields.reporter?.displayName,
                    type: data.fields.issuetype?.name,
                    priority: data.fields.priority?.name,
                    storyPoints: data.fields.customfield_10032 ?? data.fields.customfield_10016 ?? null,
                    description: data.fields.description,
                    acceptanceCriteria: data.fields.customfield_10195 || null,
                    technicalNotes: data.fields.customfield_10217 || null,
                    subtasks: data.fields.subtasks?.map((s) => ({
                        key: s.key,
                        summary: s.fields.summary,
                        status: s.fields.status?.name,
                    })),
                };
            },
        });
        this.tool({
            name: "jira_create_issue",
            description: "Create a new Jira issue",
            schema: {
                projectKey: z.string().describe("Project key (e.g. ENG02)"),
                summary: z.string().describe("Issue title"),
                issueType: z.string().optional().describe("Issue type (default: Story)"),
                priority: z.string().optional().describe("Priority: Critical, Highest, High, Medium, Low, Lowest"),
                description: z.string().optional().describe("Description text"),
                technicalNotes: z.string().optional().describe("Technical notes text"),
                acceptanceCriteria: z.string().optional().describe("Acceptance criteria text"),
                assignee: z.string().optional().describe("Assignee account ID"),
                parentKey: z.string().optional().describe("Parent issue key for sub-tasks"),
            },
            handler: async ({ projectKey, summary, issueType, description, acceptanceCriteria, technicalNotes, priority, assignee, parentKey }) => {
                const fields = {
                    project: { key: projectKey },
                    summary,
                    issuetype: { name: issueType || "Story" },
                };
                if (description) {
                    fields.description = {
                        version: 1,
                        type: "doc",
                        content: [{ type: "paragraph", content: [{ type: "text", text: description }] }],
                    };
                }
                if (technicalNotes) {
                    fields.customfield_10217 = {
                        version: 1,
                        type: "doc",
                        content: [{ type: "paragraph", content: [{ type: "text", text: technicalNotes }] }],
                    };
                }
                if (acceptanceCriteria) {
                    fields.customfield_10195 = {
                        version: 1,
                        type: "doc",
                        content: [{ type: "paragraph", content: [{ type: "text", text: acceptanceCriteria }] }],
                    };
                }
                if (priority)
                    fields.priority = { name: priority };
                if (assignee)
                    fields.assignee = { accountId: assignee };
                if (parentKey)
                    fields.parent = { key: parentKey };
                const data = await this.jiraPost("/issue", { fields });
                return { key: data.key, self: data.self };
            },
        });
        this.tool({
            name: "jira_transition",
            description: "Transition a Jira issue to a new status",
            schema: {
                issueKey: z.string().describe("Issue key"),
                transitionId: z.string().describe("Transition ID (use jira_get_issue to find available transitions)"),
            },
            handler: async ({ issueKey, transitionId }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}/transitions`;
                const response = await http.post(url, { transition: { id: transitionId } }, this.headers());
                if (!response.ok)
                    throw new Error(`Transition failed: ${response.status}`);
                return `Transitioned ${issueKey} successfully`;
            },
        });
        this.tool({
            name: "jira_add_comment",
            description: "Add a comment to a Jira issue",
            schema: {
                issueKey: z.string().describe("Issue key"),
                body: z.string().describe("Comment text"),
            },
            handler: async ({ issueKey, body }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}/comment`;
                const adfBody = {
                    body: {
                        version: 1,
                        type: "doc",
                        content: [{ type: "paragraph", content: [{ type: "text", text: body }] }],
                    },
                };
                const response = await http.post(url, adfBody, this.headers());
                if (!response.ok)
                    throw new Error(`Comment failed: ${response.status}`);
                return `Comment added to ${issueKey}`;
            },
        });
        this.tool({
            name: "jira_update_issue",
            description: "Update fields on a Jira issue",
            schema: {
                issueKey: z.string().describe("Issue key"),
                fields: z.record(z.unknown()).describe("Fields to update (e.g. {summary: 'new title'})"),
            },
            handler: async ({ issueKey, fields }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}`;
                const response = await http.put(url, { fields }, this.headers());
                if (!response.ok)
                    throw new Error(`Update failed: ${response.status}: ${response.body.slice(0, 200)}`);
                return `Updated ${issueKey}`;
            },
        });
        this.tool({
            name: "jira_assign",
            description: "Assign a Jira issue to a user",
            schema: {
                issueKey: z.string().describe("Issue key"),
                accountId: z.string().describe("Assignee account ID"),
            },
            handler: async ({ issueKey, accountId }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}/assignee`;
                const response = await http.put(url, { accountId }, this.headers());
                if (!response.ok)
                    throw new Error(`Assign failed: ${response.status}`);
                return `Assigned ${issueKey} to ${accountId}`;
            },
        });
        this.tool({
            name: "jira_search_users",
            description: "Search for Jira users by name or email",
            schema: {
                query: z.string().describe("Search query (name or email)"),
            },
            handler: async ({ query }) => {
                const data = await this.jiraFetch(`/user/search?query=${encodeURIComponent(query)}&maxResults=10`);
                return data.map((u) => ({ accountId: u.accountId, displayName: u.displayName, email: u.emailAddress }));
            },
        });
        this.tool({
            name: "jira_link_issues",
            description: "Create a link between two Jira issues",
            schema: {
                inwardIssue: z.string().describe("Inward issue key"),
                outwardIssue: z.string().describe("Outward issue key"),
                linkType: z.string().optional().describe("Link type name (default: Relates)"),
            },
            handler: async ({ inwardIssue, outwardIssue, linkType }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issueLink`;
                const response = await http.post(url, {
                    type: { name: linkType || "Relates" },
                    inwardIssue: { key: inwardIssue },
                    outwardIssue: { key: outwardIssue },
                }, this.headers());
                if (!response.ok)
                    throw new Error(`Link failed: ${response.status}`);
                return `Linked ${inwardIssue} → ${outwardIssue}`;
            },
        });
        this.tool({
            name: "jira_list_projects",
            description: "List Jira projects accessible to the user",
            schema: {},
            handler: async () => {
                const data = await this.jiraFetch("/project/search?maxResults=50");
                return data.values.map((p) => ({ key: p.key, name: p.name }));
            },
        });
        this.tool({
            name: "jira_list_link_types",
            description: "List available issue link types",
            schema: {},
            handler: async () => {
                const data = await this.jiraFetch("/issueLinkType");
                return data.issueLinkTypes.map((t) => ({ name: t.name, inward: t.inward, outward: t.outward }));
            },
        });
        this.tool({
            name: "jira_get_create_meta",
            description: "Get issue creation metadata (fields, types) for a project",
            schema: {
                projectKey: z.string().describe("Project key"),
            },
            handler: async ({ projectKey }) => {
                const data = await this.jiraFetch(`/issue/createmeta/${projectKey}/issuetypes`);
                return data;
            },
        });
        this.tool({
            name: "jira_bulk_create",
            description: "Create multiple Jira issues at once",
            schema: {
                issues: z.array(z.object({
                    projectKey: z.string(),
                    summary: z.string(),
                    issueType: z.string().optional(),
                    description: z.string().optional(),
                    parentKey: z.string().optional(),
                })).describe("Array of issues to create"),
            },
            handler: async ({ issues }) => {
                const results = [];
                for (const issue of issues) {
                    const fields = {
                        project: { key: issue.projectKey },
                        summary: issue.summary,
                        issuetype: { name: issue.issueType || "Story" },
                    };
                    if (issue.description) {
                        fields.description = { version: 1, type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: issue.description }] }] };
                    }
                    if (issue.parentKey)
                        fields.parent = { key: issue.parentKey };
                    const data = await this.jiraPost("/issue", { fields });
                    results.push({ key: data.key, summary: issue.summary });
                }
                return results;
            },
        });
        this.tool({
            name: "jira_delete_issue",
            description: "Delete a Jira issue",
            schema: {
                issueKey: z.string().describe("Issue key to delete"),
            },
            handler: async ({ issueKey }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}`;
                const response = await http.del(url, this.headers());
                if (!response.ok)
                    throw new Error(`Delete failed: ${response.status}`);
                return `Deleted ${issueKey}`;
            },
        });
        this.tool({
            name: "jira_log_work",
            description: "Log time spent on a Jira issue",
            schema: {
                issueKey: z.string().describe("Issue key"),
                timeSpent: z.string().describe("Time spent (e.g. '2h', '1d', '30m')"),
                comment: z.string().optional().describe("Work log comment"),
            },
            handler: async ({ issueKey, timeSpent, comment }) => {
                const url = `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}/worklog`;
                const body = { timeSpent };
                if (comment) {
                    body.comment = { version: 1, type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: comment }] }] };
                }
                const response = await http.post(url, body, this.headers());
                if (!response.ok)
                    throw new Error(`Log work failed: ${response.status}`);
                return `Logged ${timeSpent} on ${issueKey}`;
            },
        });
    }
}
const server = new JiraServer();
server.start().catch((err) => {
    process.stderr.write(`Fatal: ${err.message}\n`);
    process.exit(1);
});
