#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, http, keychainGet } from "@ai-mcp/sdk";
const SNOW_URL = process.env.SNOW_INSTANCE_URL || "";
class ServiceNowServer extends SlyMcpServer {
    constructor() {
        super({ name: "servicenow", version: "3.0.0", requiredEnv: ["SNOW_USERNAME", "SNOW_PASSWORD"] });
        this.registerTools();
    }
    h() {
        const user = keychainGet("SNOW_USERNAME") || process.env.SNOW_USERNAME || "";
        const pass = keychainGet("SNOW_PASSWORD") || process.env.SNOW_PASSWORD || "";
        return { Authorization: "Basic " + Buffer.from(`${user}:${pass}`).toString("base64"), Accept: "application/json", "Content-Type": "application/json" };
    }
    async get(path) { const r = await http.get(`${SNOW_URL}${path}`, this.h()); if (!r.ok)
        throw new Error(`SNOW ${r.status}`); return r.json(); }
    async post(path, body) { const r = await http.post(`${SNOW_URL}${path}`, body, this.h()); if (!r.ok)
        throw new Error(`SNOW ${r.status}`); return r.json(); }
    registerTools() {
        this.tool({ name: "snow_search", description: "Search ServiceNow records", schema: { table: z.string(), query: z.string(), limit: z.number().optional() },
            handler: async ({ table, query, limit }) => { const d = await this.get(`/api/now/table/${table}?sysparm_query=${encodeURIComponent(query)}&sysparm_limit=${limit || 10}`); return d.result; }
        });
        this.tool({ name: "snow_get_record", description: "Get a ServiceNow record by sys_id", schema: { table: z.string(), sysId: z.string() },
            handler: async ({ table, sysId }) => { const d = await this.get(`/api/now/table/${table}/${sysId}`); return d.result; }
        });
        this.tool({ name: "snow_create_incident", description: "Create a new incident", schema: { short_description: z.string(), description: z.string().optional(), urgency: z.string().optional(), assignment_group: z.string().optional() },
            handler: async (args) => { const d = await this.post("/api/now/table/incident", args); return { sys_id: d.result.sys_id, number: d.result.number }; }
        });
        this.tool({ name: "snow_update_record", description: "Update a ServiceNow record", schema: { table: z.string(), sysId: z.string(), fields: z.record(z.string()) },
            handler: async ({ table, sysId, fields }) => { const r = await http.put(`${SNOW_URL}/api/now/table/${table}/${sysId}`, fields, this.h()); if (!r.ok)
                throw new Error(`Update failed: ${r.status}`); return r.json(); }
        });
        this.tool({ name: "snow_resolve_incident", description: "Resolve an incident", schema: { sysId: z.string(), close_notes: z.string(), close_code: z.string().optional() },
            handler: async ({ sysId, close_notes, close_code }) => { const r = await http.put(`${SNOW_URL}/api/now/table/incident/${sysId}`, { state: "6", close_notes, close_code: close_code || "Solved (Permanently)" }, this.h()); if (!r.ok)
                throw new Error(`Resolve failed: ${r.status}`); return "Incident resolved"; }
        });
        this.tool({ name: "snow_search_cmdb", description: "Search CMDB configuration items", schema: { query: z.string(), limit: z.number().optional() },
            handler: async ({ query, limit }) => { const d = await this.get(`/api/now/table/cmdb_ci?sysparm_query=${encodeURIComponent(query)}&sysparm_limit=${limit || 10}`); return d.result; }
        });
        this.tool({ name: "snow_get_change", description: "Get a change request", schema: { number: z.string() },
            handler: async ({ number }) => { const d = await this.get(`/api/now/table/change_request?sysparm_query=number=${number}`); return d.result?.[0]; }
        });
        this.tool({ name: "snow_create_change", description: "Create a change request", schema: { short_description: z.string(), description: z.string().optional(), type: z.string().optional().describe("Normal/Emergency/Standard"), risk: z.string().optional().describe("High/Moderate/Low"), assignment_group: z.string().optional() },
            handler: async (args) => { const { type, risk, assignment_group, ...rest } = args; const body = { ...rest, type: type || "normal" }; if (risk)
                body.risk = risk; if (assignment_group)
                body.assignment_group = assignment_group; const d = await this.post("/api/now/table/change_request", body); return { sys_id: d.result.sys_id, number: d.result.number }; }
        });
        this.tool({ name: "snow_search_kb", description: "Search knowledge base articles", schema: { query: z.string(), limit: z.number().optional() },
            handler: async ({ query, limit }) => { const d = await this.get(`/api/now/table/kb_knowledge?sysparm_query=short_descriptionLIKE${query}^ORtextLIKE${query}&sysparm_limit=${limit || 5}`); return d.result; }
        });
        this.tool({ name: "snow_get_user", description: "Get ServiceNow user details", schema: { username: z.string() },
            handler: async ({ username }) => { const d = await this.get(`/api/now/table/sys_user?sysparm_query=user_name=${username}`); return d.result?.[0]; }
        });
        this.tool({ name: "snow_list_incidents", description: "List recent incidents", schema: { assignment_group: z.string().optional(), limit: z.number().optional() },
            handler: async ({ assignment_group, limit }) => { let q = "state!=7^ORDERBYDESCsys_created_on"; if (assignment_group)
                q = `assignment_group.name=${assignment_group}^${q}`; const d = await this.get(`/api/now/table/incident?sysparm_query=${encodeURIComponent(q)}&sysparm_limit=${limit || 10}&sysparm_fields=number,short_description,state,priority,assigned_to`); return d.result; }
        });
        this.tool({ name: "snow_search_problems", description: "Search problem records", schema: { query: z.string().optional(), state: z.string().optional(), assignment_group: z.string().optional(), limit: z.number().optional() },
            handler: async ({ query, state, assignment_group, limit }) => { let q = "ORDERBYDESCsys_created_on"; if (query)
                q = `short_descriptionLIKE${query}^${q}`; if (state)
                q = `state=${state}^${q}`; if (assignment_group)
                q = `assignment_group.nameLIKE${assignment_group}^${q}`; const d = await this.get(`/api/now/table/problem?sysparm_query=${encodeURIComponent(q)}&sysparm_limit=${limit || 10}&sysparm_fields=number,short_description,state,priority,assigned_to,cause_notes,fix_notes,workaround`); return d.result; }
        });
        this.tool({ name: "snow_get_problem", description: "Get problem record details by number", schema: { number: z.string().describe("Problem number e.g. PRB0012345") },
            handler: async ({ number }) => { const d = await this.get(`/api/now/table/problem?sysparm_query=number=${number}&sysparm_fields=number,short_description,description,state,priority,assigned_to,assignment_group,cause_notes,fix_notes,workaround,sys_created_on,sys_updated_on,cmdb_ci,business_service`); return d.result?.[0]; }
        });
        this.tool({ name: "snow_search_knowledge", description: "Search knowledge base articles", schema: { query: z.string(), knowledge_base: z.string().optional().describe("KB name filter e.g. IT, HR"), workflow_state: z.string().optional().describe("published/draft/retired"), limit: z.number().optional() },
            handler: async ({ query, knowledge_base, workflow_state, limit }) => { let q = `short_descriptionLIKE${query}^ORtextLIKE${query}^workflow_state=${workflow_state || "published"}`; if (knowledge_base)
                q += `^kb_knowledge_base.title=${knowledge_base}`; const d = await this.get(`/api/now/table/kb_knowledge?sysparm_query=${encodeURIComponent(q)}&sysparm_limit=${limit || 10}&sysparm_fields=number,short_description,workflow_state,sys_view_count,author,sys_updated_on,kb_knowledge_base,kb_category`); return d.result; }
        });
        this.tool({ name: "snow_get_kb_article", description: "Get full knowledge base article by number", schema: { number: z.string().describe("KB article number e.g. KB0010001") },
            handler: async ({ number }) => { const d = await this.get(`/api/now/table/kb_knowledge?sysparm_query=number=${number}&sysparm_fields=number,short_description,text,workflow_state,author,sys_view_count,rating,sys_created_on,sys_updated_on,kb_knowledge_base,kb_category`); const article = d.result?.[0]; if (article?.text)
                article.text = article.text.replace(/<[^>]+>/g, "").substring(0, 5000); return article; }
        });
        this.tool({ name: "snow_get_major_incidents", description: "Get active major/P1 incidents", schema: { severity: z.string().optional().describe("Filter by severity: 1, 2, or 3"), active_only: z.boolean().optional().describe("Only active MIs, default true"), assignment_group: z.string().optional(), limit: z.number().optional() },
            handler: async ({ severity, active_only, assignment_group, limit }) => { let q = "ORDERBYDESCsys_created_on"; if (active_only !== false)
                q = `active=true^${q}`; if (severity)
                q = `severity=${severity}^${q}`; if (assignment_group)
                q = `assignment_group.nameLIKE${assignment_group}^${q}`; const d = await this.get(`/api/now/table/u_major_incident?sysparm_query=${encodeURIComponent(q)}&sysparm_limit=${limit || 20}&sysparm_fields=number,short_description,severity,state,assignment_group,sys_created_on,u_category_details,active`); return d.result; }
        });
        this.tool({ name: "snow_search_security", description: "Search security incidents", schema: { active_only: z.boolean().optional().describe("Only active incidents, default true"), assignment_group: z.string().optional(), days_back: z.number().optional().describe("Number of days to look back, default 7"), limit: z.number().optional() },
            handler: async ({ active_only, assignment_group, days_back, limit }) => { const since = new Date(Date.now() - (days_back || 7) * 86400000).toISOString().split("T")[0]; let q = `sys_created_on>=${since}^ORDERBYDESCsys_created_on`; if (active_only !== false)
                q = `active=true^${q}`; if (assignment_group)
                q = `assignment_group.nameLIKE${assignment_group}^${q}`; const d = await this.get(`/api/now/table/u_security_incident?sysparm_query=${encodeURIComponent(q)}&sysparm_limit=${limit || 20}&sysparm_fields=number,short_description,state,priority,assignment_group,sys_created_on,u_type,u_environment,active`); return d.result; }
        });
    }
}
new ServiceNowServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });
