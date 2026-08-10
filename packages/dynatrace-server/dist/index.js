#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, http } from "@ai-mcp/sdk";
const NONPROD_URL = process.env.DYNATRACE_NONPROD_BASE_URL || "";
const PROD_URL = process.env.DYNATRACE_PROD_BASE_URL || "";
const OAUTH_CLIENT_ID = process.env.DYNATRACE_OAUTH_CLIENT_ID || "";
const OAUTH_CLIENT_SECRET = process.env.DYNATRACE_OAUTH_CLIENT_SECRET || "";
const OAUTH_TOKEN_URL = process.env.DYNATRACE_OAUTH_TOKEN_URL || "https://sso.dynatrace.com/sso/oauth2/token";
class DynatraceServer extends SlyMcpServer {
    oauthToken = null;
    oauthExpiry = 0;
    constructor() {
        super({ name: "dynatrace", version: "3.0.0", requiredEnv: ["DYNATRACE_NONPROD_API_TOKEN"] });
        this.registerTools();
    }
    h(env) {
        const token = env === "prod" ? (process.env.DYNATRACE_PROD_API_TOKEN || "") : (process.env.DYNATRACE_NONPROD_API_TOKEN || "");
        return { Authorization: `Api-Token ${token}`, Accept: "application/json" };
    }
    async oauthHeaders() {
        if (!OAUTH_CLIENT_ID || !OAUTH_CLIENT_SECRET)
            throw new Error("Log search requires OAuth. Set DYNATRACE_OAUTH_CLIENT_ID and DYNATRACE_OAUTH_CLIENT_SECRET env vars.");
        if (this.oauthToken && Date.now() < this.oauthExpiry)
            return { Authorization: `Bearer ${this.oauthToken}`, Accept: "application/json" };
        const body = { grant_type: "client_credentials", client_id: OAUTH_CLIENT_ID, client_secret: OAUTH_CLIENT_SECRET, scope: "storage:logs:read storage:events:read" };
        const r = await http.post(OAUTH_TOKEN_URL, body, { "Content-Type": "application/x-www-form-urlencoded" });
        if (!r.ok)
            throw new Error(`OAuth token failed: ${r.status} ${r.body.slice(0, 200)}`);
        const data = r.json();
        this.oauthToken = data.access_token;
        this.oauthExpiry = Date.now() + (data.expires_in - 60) * 1000;
        return { Authorization: `Bearer ${this.oauthToken}`, Accept: "application/json" };
    }
    url(env) { return env === "prod" ? PROD_URL : NONPROD_URL; }
    async get(env, path) { const r = await http.get(`${this.url(env)}/api/v2${path}`, this.h(env)); if (!r.ok)
        throw new Error(`DT ${r.status}: ${r.body.slice(0, 200)}`); return r.json(); }
    async getWithOAuth(env, path) { const headers = await this.oauthHeaders(); const r = await http.get(`${this.url(env)}/api/v2${path}`, headers); if (!r.ok)
        throw new Error(`DT ${r.status}: ${r.body.slice(0, 200)}`); return r.json(); }
    registerTools() {
        this.tool({ name: "list_problems", description: "List Dynatrace problems", schema: { env: z.enum(["nonprod", "prod"]).optional(), from: z.string().optional(), status: z.string().optional() },
            handler: async ({ env, from, status }) => { const e = env || "nonprod"; let q = `from=${from || "-2h"}&to=now`; if (status)
                q += `&problemSelector=status("${status}")`; return await this.get(e, `/problems?${q}`); }
        });
        this.tool({ name: "get_problem", description: "Get problem details by ID", schema: { env: z.enum(["nonprod", "prod"]).optional(), problemId: z.string() },
            handler: async ({ env, problemId }) => { return await this.get(env || "nonprod", `/problems/${problemId}`); }
        });
        this.tool({ name: "list_entities", description: "List monitored entities", schema: { env: z.enum(["nonprod", "prod"]).optional(), entitySelector: z.string() },
            handler: async ({ env, entitySelector }) => { return await this.get(env || "nonprod", `/entities?entitySelector=${encodeURIComponent(entitySelector)}`); }
        });
        this.tool({ name: "search_logs", description: "Search logs (requires Grail/OAuth)", schema: { env: z.enum(["nonprod", "prod"]).optional(), query: z.string(), from: z.string().optional() },
            handler: async ({ env, query, from }) => { return await this.getWithOAuth(env || "nonprod", `/logs/search?query=${encodeURIComponent(query)}&from=${from || "-1h"}&to=now&limit=20&sort=-timestamp`); }
        });
        this.tool({ name: "query_metrics", description: "Query metrics", schema: { env: z.enum(["nonprod", "prod"]).optional(), metricSelector: z.string(), from: z.string().optional() },
            handler: async ({ env, metricSelector, from }) => { return await this.get(env || "nonprod", `/metrics/query?metricSelector=${encodeURIComponent(metricSelector)}&from=${from || "-1h"}&to=now`); }
        });
        this.tool({ name: "list_events", description: "List events", schema: { env: z.enum(["nonprod", "prod"]).optional(), from: z.string().optional(), eventType: z.string().optional() },
            handler: async ({ env, from, eventType }) => { let q = `from=${from || "-2h"}&to=now`; if (eventType)
                q += `&eventSelector=type("${eventType}")`; return await this.get(env || "nonprod", `/events?${q}`); }
        });
        this.tool({ name: "list_releases", description: "List deployment releases", schema: { env: z.enum(["nonprod", "prod"]).optional(), from: z.string().optional() },
            handler: async ({ env, from }) => { return await this.get(env || "nonprod", `/releases?from=${from || "-7d"}&to=now`); }
        });
        this.tool({ name: "list_vulnerabilities", description: "List security vulnerabilities", schema: { env: z.enum(["nonprod", "prod"]).optional() },
            handler: async ({ env }) => { return await this.get(env || "nonprod", "/securityProblems?pageSize=50"); }
        });
        this.tool({ name: "get_entity", description: "Get entity details", schema: { env: z.enum(["nonprod", "prod"]).optional(), entityId: z.string() },
            handler: async ({ env, entityId }) => { return await this.get(env || "nonprod", `/entities/${entityId}`); }
        });
        this.tool({ name: "list_slos", description: "List SLOs", schema: { env: z.enum(["nonprod", "prod"]).optional() },
            handler: async ({ env }) => { return await this.get(env || "nonprod", "/slo?pageSize=50"); }
        });
        this.tool({ name: "get_slo", description: "Get SLO details", schema: { env: z.enum(["nonprod", "prod"]).optional(), sloId: z.string() },
            handler: async ({ env, sloId }) => { return await this.get(env || "nonprod", `/slo/${sloId}`); }
        });
        this.tool({ name: "list_audit_logs", description: "List audit log entries", schema: { env: z.enum(["nonprod", "prod"]).optional(), from: z.string().optional() },
            handler: async ({ env, from }) => { return await this.get(env || "nonprod", `/auditlogs?from=${from || "-24h"}&to=now`); }
        });
        this.tool({ name: "get_settings", description: "Get settings for a schema", schema: { env: z.enum(["nonprod", "prod"]).optional(), schemaId: z.string() },
            handler: async ({ env, schemaId }) => { return await this.get(env || "nonprod", `/settings/objects?schemaIds=${schemaId}&pageSize=50`); }
        });
        this.tool({ name: "get_deployment_status", description: "Get OneAgent deployment status", schema: { env: z.enum(["nonprod", "prod"]).optional() },
            handler: async ({ env }) => { return await this.get(env || "nonprod", "/deployment/installer/agent/connectioninfo"); }
        });
    }
}
new DynatraceServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });
