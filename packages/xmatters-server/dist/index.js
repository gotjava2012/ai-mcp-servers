#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, http, keychainGet } from "@ai-mcp/sdk";
const BASE = process.env.XMATTERS_BASE_URL || "";
class XmattersServer extends SlyMcpServer {
    constructor() {
        super({ name: "xmatters", version: "3.0.0", requiredEnv: ["XMATTERS_API_KEY"] });
        this.registerTools();
    }
    h() {
        const key = keychainGet("XMATTERS_API_KEY") || process.env.XMATTERS_API_KEY || "";
        const secret = keychainGet("XMATTERS_API_SECRET") || process.env.XMATTERS_API_SECRET || "";
        return { Authorization: "Basic " + Buffer.from(`${key}:${secret}`).toString("base64"), Accept: "application/json" };
    }
    async get(path) { const r = await http.get(`${BASE}/api/xm/1${path}`, this.h()); if (!r.ok)
        throw new Error(`xM ${r.status}`); return r.json(); }
    registerTools() {
        this.tool({ name: "list_groups", description: "List on-call groups", schema: { search: z.string().optional() },
            handler: async ({ search }) => { let p = "/groups?limit=50"; if (search)
                p += `&search=${encodeURIComponent(search)}`; return await this.get(p); }
        });
        this.tool({ name: "get_group", description: "Get group details", schema: { groupId: z.string() },
            handler: async ({ groupId }) => { return await this.get(`/groups/${groupId}`); }
        });
        this.tool({ name: "get_oncall", description: "Get who is currently on-call for a group", schema: { groupId: z.string() },
            handler: async ({ groupId }) => { return await this.get(`/on-call?groups=${groupId}`); }
        });
        this.tool({ name: "list_shifts", description: "List shifts for a group", schema: { groupId: z.string() },
            handler: async ({ groupId }) => { return await this.get(`/groups/${groupId}/shifts`); }
        });
        this.tool({ name: "get_shift", description: "Get shift details", schema: { groupId: z.string(), shiftId: z.string() },
            handler: async ({ groupId, shiftId }) => { return await this.get(`/groups/${groupId}/shifts/${shiftId}`); }
        });
        this.tool({ name: "list_members", description: "List group members", schema: { groupId: z.string() },
            handler: async ({ groupId }) => { return await this.get(`/groups/${groupId}/members`); }
        });
        this.tool({ name: "get_person", description: "Get person details", schema: { personId: z.string() },
            handler: async ({ personId }) => { return await this.get(`/people/${personId}`); }
        });
        this.tool({ name: "search_people", description: "Search people", schema: { query: z.string() },
            handler: async ({ query }) => { return await this.get(`/people?search=${encodeURIComponent(query)}`); }
        });
        this.tool({ name: "list_events", description: "List recent events", schema: { status: z.string().optional() },
            handler: async ({ status }) => { let p = "/events?limit=20"; if (status)
                p += `&status=${status}`; return await this.get(p); }
        });
        this.tool({ name: "get_event", description: "Get event details", schema: { eventId: z.string() },
            handler: async ({ eventId }) => { return await this.get(`/events/${eventId}`); }
        });
        this.tool({ name: "list_escalations", description: "List escalation policies", schema: {},
            handler: async () => { return await this.get("/escalation-policies?limit=50"); }
        });
        this.tool({ name: "list_services", description: "List services", schema: { search: z.string().optional() },
            handler: async ({ search }) => { let p = "/services?limit=50"; if (search)
                p += `&search=${encodeURIComponent(search)}`; return await this.get(p); }
        });
        this.tool({ name: "get_service", description: "Get service details", schema: { serviceId: z.string() },
            handler: async ({ serviceId }) => { return await this.get(`/services/${serviceId}`); }
        });
    }
}
new XmattersServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });
