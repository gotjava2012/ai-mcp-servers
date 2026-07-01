# ServiceNow MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/servicenow-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

ServiceNow — incidents, changes, problems via OAuth2 (6 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `SNOW_INSTANCE_URL` | Yes | e.g. `https://your-instance.service-now.com` |
| `SNOW_USERNAME` | Yes | ServiceNow username |
| `SNOW_PASSWORD` | Yes | ServiceNow password |

## Tools (6)

See `index.js` for the full tool list.
