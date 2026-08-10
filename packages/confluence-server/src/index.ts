#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { SlyMcpServer, z, http, atlassianAuth } from "@ai-mcp/sdk";

const BASE_URL = process.env.CONFLUENCE_BASE_URL || "";

class ConfluenceServer extends SlyMcpServer {
  private authHeader: string;
  constructor() {
    super({ name: "confluence", version: "3.0.0", requiredEnv: ["CONFLUENCE_API_TOKEN"] });
    this.authHeader = atlassianAuth("CONFLUENCE_EMAIL", "jira-api-token") || "";
    this.registerTools();
  }
  private h(): Record<string, string> { return { Authorization: this.authHeader, Accept: "application/json", "Content-Type": "application/json" }; }
  private async get(path: string) { const r = await http.get(`${BASE_URL}/rest/api${path}`, this.h()); if (!r.ok) throw new Error(`Confluence ${r.status}: ${r.body.slice(0,200)}`); return r.json(); }

  private registerTools() {
    this.tool({ name: "confluence_search", description: "Search Confluence content using CQL", schema: { cql: z.string(), limit: z.number().optional() },
      handler: async ({ cql, limit }) => { const d: any = await this.get(`/search?cql=${encodeURIComponent(cql)}&limit=${limit||10}`); return d.results?.map((r:any) => ({ title: r.title, id: r.content?.id, space: r.resultGlobalContainer?.title, url: `${BASE_URL}${r._links?.webui}` })); }
    });
    this.tool({ name: "confluence_get_page", description: "Get a Confluence page by ID", schema: { pageId: z.string() },
      handler: async ({ pageId }) => { return await this.get(`/content/${pageId}?expand=body.storage,version`); }
    });
    this.tool({ name: "confluence_get_page_by_title", description: "Get a page by space key and title", schema: { spaceKey: z.string(), title: z.string() },
      handler: async ({ spaceKey, title }) => { const d: any = await this.get(`/content?spaceKey=${spaceKey}&title=${encodeURIComponent(title)}&expand=body.storage`); return d.results?.[0] || null; }
    });
    this.tool({ name: "confluence_create_page", description: "Create a new Confluence page", schema: { spaceKey: z.string(), title: z.string(), body: z.string(), parentId: z.string().optional() },
      handler: async ({ spaceKey, title, body, parentId }) => { const payload: any = { type: "page", title, space: { key: spaceKey }, body: { storage: { value: body, representation: "storage" } } }; if (parentId) payload.ancestors = [{ id: parentId }]; const r = await http.post(`${BASE_URL}/rest/api/content`, payload, this.h()); if (!r.ok) throw new Error(`Create failed: ${r.status}`); return r.json(); }
    });
    this.tool({ name: "confluence_update_page", description: "Update an existing Confluence page", schema: { pageId: z.string(), title: z.string(), body: z.string(), version: z.number() },
      handler: async ({ pageId, title, body, version }) => { const payload = { type: "page", title, version: { number: version }, body: { storage: { value: body, representation: "storage" } } }; const r = await http.put(`${BASE_URL}/rest/api/content/${pageId}`, payload, this.h()); if (!r.ok) throw new Error(`Update failed: ${r.status}`); return r.json(); }
    });
    this.tool({ name: "confluence_get_spaces", description: "List Confluence spaces", schema: { limit: z.number().optional() },
      handler: async ({ limit }) => { const d: any = await this.get(`/space?limit=${limit||25}`); return d.results?.map((s:any) => ({ key: s.key, name: s.name })); }
    });
    this.tool({ name: "confluence_get_children", description: "Get child pages of a page", schema: { pageId: z.string() },
      handler: async ({ pageId }) => { const d: any = await this.get(`/content/${pageId}/child/page?limit=50`); return d.results?.map((p:any) => ({ id: p.id, title: p.title })); }
    });
  }
}
new ConfluenceServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });