# Dynatrace MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/dynatrace-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Multi-environment Dynatrace monitoring with OAuth2 support for the Log API (14 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `DYNATRACE_NONPROD_BASE_URL` | For nonprod | Nonprod environment URL |
| `DYNATRACE_NONPROD_API_TOKEN` | For nonprod | Nonprod API token |
| `DYNATRACE_PROD_BASE_URL` | For prod | Prod environment URL |
| `DYNATRACE_PROD_API_TOKEN` | For prod | Prod API token |
| `DYNATRACE_OAUTH_CLIENT_ID` | For logs | OAuth2 client ID |
| `DYNATRACE_OAUTH_CLIENT_SECRET` | For logs | OAuth2 client secret |
| `DYNATRACE_ACCOUNT_URN` | For logs | Account URN for OAuth scope |

## Multi-Environment Support

Every tool accepts an optional `env` parameter (`nonprod`, `prod`). Defaults to nonprod.

## OAuth2 for Log API

The `search_logs` tool requires OAuth2 (not API tokens):
1. Go to Dynatrace Account Management -> OAuth clients
2. Create a client with scope: `storage:logs:read storage:events:read`
3. Store credentials in Keychain

## Tools (14)

| Tool | Description |
|------|-------------|
| `list_problems` | List problems (open by default) |
| `get_problem` | Get problem details by ID |
| `close_problem` | Close a problem with a message |
| `list_entities` | List monitored entities (hosts, services, etc.) |
| `get_entity` | Get entity details by ID |
| `list_metrics` | List available metric definitions |
| `query_metrics` | Query metric data points (time series) |
| `list_events` | List events within a timeframe |
| `search_logs` | Search log entries (requires OAuth2) |
| `list_slos` | List Service Level Objectives |
| `list_releases` | List recent releases |
| `list_audit_logs` | List audit log entries |
| `list_vulnerabilities` | List security vulnerabilities |
| `get_vulnerability` | Get vulnerability details |
