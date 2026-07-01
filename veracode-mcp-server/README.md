# Veracode MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/veracode-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Application security scanning — scan status, findings, policy compliance (6 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `VERACODE_API_ID` | Yes | Veracode API ID |
| `VERACODE_API_KEY` | Yes | Veracode API Key |

## Tools (6)

| Tool | Description |
|------|-------------|
| `get_applications` | List all applications |
| `get_application_details` | Get app details by GUID |
| `get_application_details_by_name` | Get app details by name |
| `search_applications` | Search applications by name |
| `get_findings` | Get vulnerabilities for an app |
| `get_findings_by_name` | Get findings by app name |
| `get_scan_status` | Get scan status and summary |
| `get_policy_compliance` | Check policy compliance |
