# Confluence MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/confluence-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Confluence Cloud — search pages, get content, list spaces, child pages, comments (7 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `CONFLUENCE_BASE_URL` | Yes | e.g. `https://your-instance.atlassian.net/wiki` |
| `CONFLUENCE_EMAIL` | Yes | Your Atlassian email |
| `CONFLUENCE_API_TOKEN` | Yes | Atlassian API token |

## Tools (7)

| Tool | Description |
|------|-------------|
| `confluence_search` | Search using CQL |
| `confluence_get_page` | Get a page by ID with body content |
| `confluence_get_page_by_title` | Find a page by title and space key |
| `confluence_get_child_pages` | Get child pages of a parent |
| `confluence_get_page_comments` | Get comments on a page |
| `confluence_get_space_pages` | List pages in a space |
| `confluence_list_spaces` | List available spaces |
