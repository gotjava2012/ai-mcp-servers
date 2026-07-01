// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const { CONFLUENCE_BASE_URL, CONFLUENCE_EMAIL, CONFLUENCE_API_TOKEN } = process.env;
if (!CONFLUENCE_BASE_URL || !CONFLUENCE_EMAIL || !CONFLUENCE_API_TOKEN) {
  console.error("Missing required env vars: CONFLUENCE_BASE_URL, CONFLUENCE_EMAIL, CONFLUENCE_API_TOKEN");
  process.exit(1);
}

const headers = {
  Authorization: `Basic ${Buffer.from(`${CONFLUENCE_EMAIL}:${CONFLUENCE_API_TOKEN}`).toString("base64")}`,
  Accept: "application/json",
  "Content-Type": "application/json",
};

async function confluenceFetch(path, opts = {}) {
  const url = `${CONFLUENCE_BASE_URL.replace(/\/$/, "")}${path}`;
  const res = await fetch(url, { headers, ...opts });
  const text = await res.text();
  if (!res.ok) throw new Error(`Confluence ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

function reply(data) {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

const server = new McpServer({ name: "confluence", version: "1.0.0" });

// --- search ---
server.tool(
  "confluence_search",
  "Search Confluence using CQL (Confluence Query Language)",
  {
    cql: z.string().describe("CQL query, e.g. 'space = PPA AND title ~ \"Item Banking\"'"),
    limit: z.number().optional().default(10),
  },
  async ({ cql, limit }) => {
    const data = await confluenceFetch(`/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=${limit}`);
    const results = data.results.map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      space: r.space?.key,
      url: `${CONFLUENCE_BASE_URL}/pages/viewpage.action?pageId=${r.id}`,
    }));
    return reply({ total: data.totalSize, results });
  }
);

// --- get_page ---
server.tool(
  "confluence_get_page",
  "Get a Confluence page by ID with its body content",
  {
    pageId: z.string().describe("Page ID"),
    format: z.enum(["storage", "view"]).optional().default("view").describe("Body format: storage (raw HTML) or view (rendered)"),
  },
  async ({ pageId, format }) => {
    const data = await confluenceFetch(`/rest/api/content/${pageId}?expand=body.${format},version,space,ancestors`);
    return reply({
      id: data.id,
      title: data.title,
      space: data.space?.key,
      version: data.version?.number,
      url: `${CONFLUENCE_BASE_URL}/pages/viewpage.action?pageId=${data.id}`,
      ancestors: (data.ancestors || []).map((a) => ({ id: a.id, title: a.title })),
      body: data.body?.[format]?.value || "",
    });
  }
);

// --- get_page_by_title ---
server.tool(
  "confluence_get_page_by_title",
  "Find a page by its title and space key",
  {
    spaceKey: z.string().describe("Space key, e.g. PPA"),
    title: z.string().describe("Page title"),
  },
  async ({ spaceKey, title }) => {
    const data = await confluenceFetch(
      `/rest/api/content?spaceKey=${encodeURIComponent(spaceKey)}&title=${encodeURIComponent(title)}&expand=body.view,version`
    );
    if (!data.results?.length) return reply("No page found");
    const page = data.results[0];
    return reply({
      id: page.id,
      title: page.title,
      version: page.version?.number,
      url: `${CONFLUENCE_BASE_URL}/pages/viewpage.action?pageId=${page.id}`,
      body: page.body?.view?.value || "",
    });
  }
);

// --- list_spaces ---
server.tool(
  "confluence_list_spaces",
  "List available Confluence spaces",
  { limit: z.number().optional().default(25) },
  async ({ limit }) => {
    const data = await confluenceFetch(`/rest/api/space?limit=${limit}`);
    const spaces = data.results.map((s) => ({
      key: s.key,
      name: s.name,
      type: s.type,
    }));
    return reply(spaces);
  }
);

// --- get_space_pages ---
server.tool(
  "confluence_get_space_pages",
  "List pages in a space",
  {
    spaceKey: z.string().describe("Space key, e.g. PPA"),
    limit: z.number().optional().default(25),
  },
  async ({ spaceKey, limit }) => {
    const data = await confluenceFetch(`/rest/api/content?spaceKey=${encodeURIComponent(spaceKey)}&type=page&limit=${limit}&expand=version`);
    const pages = data.results.map((p) => ({
      id: p.id,
      title: p.title,
      version: p.version?.number,
      url: `${CONFLUENCE_BASE_URL}/pages/viewpage.action?pageId=${p.id}`,
    }));
    return reply({ total: data.size, pages });
  }
);

// --- get_child_pages ---
server.tool(
  "confluence_get_child_pages",
  "Get child pages of a parent page",
  {
    pageId: z.string().describe("Parent page ID"),
    limit: z.number().optional().default(25),
  },
  async ({ pageId, limit }) => {
    const data = await confluenceFetch(`/rest/api/content/${pageId}/child/page?limit=${limit}&expand=version`);
    const pages = data.results.map((p) => ({
      id: p.id,
      title: p.title,
      version: p.version?.number,
      url: `${CONFLUENCE_BASE_URL}/pages/viewpage.action?pageId=${p.id}`,
    }));
    return reply(pages);
  }
);

// --- get_page_comments ---
server.tool(
  "confluence_get_page_comments",
  "Get comments on a page",
  {
    pageId: z.string().describe("Page ID"),
    limit: z.number().optional().default(10),
  },
  async ({ pageId, limit }) => {
    const data = await confluenceFetch(`/rest/api/content/${pageId}/child/comment?limit=${limit}&expand=body.view,version`);
    const comments = data.results.map((c) => ({
      id: c.id,
      author: c.version?.by?.displayName,
      created: c.version?.when,
      body: c.body?.view?.value || "",
    }));
    return reply(comments);
  }
);

// --- update_page ---
server.tool(
  "confluence_update_page",
  "Update a Confluence page's content. Requires pageId, new body content, and the current version number (will increment automatically).",
  {
    pageId: z.string().describe("Page ID"),
    title: z.string().describe("Page title (required by Confluence API even if unchanged)"),
    body: z.string().describe("New page body in Confluence storage format (XHTML)"),
    version: z.number().describe("Current version number (will be incremented by 1)"),
    content_format: z.enum(["storage", "markdown"]).optional().default("storage").describe("Content format: storage (XHTML) or markdown"),
  },
  async ({ pageId, title, body, version, content_format }) => {
    const format = content_format === "markdown" ? "wiki" : "storage";
    const payload = {
      version: { number: version + 1 },
      title,
      type: "page",
      body: { [format]: { value: body, representation: format } },
    };
    const data = await confluenceFetch(`/rest/api/content/${pageId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    return reply({
      id: data.id,
      title: data.title,
      version: data.version?.number,
      url: `${CONFLUENCE_BASE_URL}/pages/viewpage.action?pageId=${data.id}`,
      message: "Page updated successfully",
    });
  }
);

// Start
const transport = new StdioServerTransport();
await server.connect(transport);