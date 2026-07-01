# MCP Gateway

Orchestrates all MCP servers in this repo through a single entry point.

## Setup

```bash
cd gateway
npm install
npm run build
```

## Usage

From the repo root, add to `~/.kiro/settings/mcp.json`:

```json
{
  "mcpServers": {
    "gateway": {
      "command": "node",
      "args": ["/path/to/ai-mcp-servers/gateway/dist/gateway.js", "/path/to/ai-mcp-servers/mcp-gateway.json"],
      "cwd": "/path/to/ai-mcp-servers"
    }
  }
}
```

The `cwd` is important — the config uses relative paths to each server's entry point.

## How it works

1. Reads `mcp-gateway.json` for the list of child servers
2. Spawns each as a subprocess via stdio
3. Discovers all tools from each child
4. Exposes them (no prefix by default — configurable via `toolPrefix` in config)
5. Routes `callTool` requests to the correct child
6. Health-checks each child every 60s
7. Auto-reconnects on child crash (3 retries, 5s delay)
8. Circuit breaker per server — prevents cascading failures

## Server Registry (`mcp-gateway.json`)

All servers now use v3 paths under `packages/`:

```json
{
  "name": "jira",
  "command": "node",
  "args": ["packages/jira-server/dist/index.js"],
  "toolPrefix": ""
}
```

## Adding a new server

1. Create `packages/my-server/` with `src/index.ts`
2. Extend `SlyMcpServer` from `@mcp/sdk`
3. Build: `cd packages/my-server && npm install && npm run build`
4. Add entry to `mcp-gateway.json`
5. Restart the gateway

## Running tests

```bash
cd gateway
npm test
```
