# xMatters MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/xmatters-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

On-call management — groups, shifts, members, absences, escalations (10 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `XMATTERS_BASE_URL` | Yes | xMatters instance URL |
| `XMATTERS_USERNAME` | Yes | xMatters username |
| `XMATTERS_PASSWORD` | Yes | xMatters password |

## Tools (10)

| Tool | Description |
|------|-------------|
| `get_groups` | Search for groups |
| `get_group_members` | Get members of a group |
| `get_on_call` | Get who is currently on call |
| `get_on_call_summary` | On-call summary with escalation order |
| `get_people` | Search for people |
| `get_shifts` | Get shifts in a group |
| `create_group` | Create a new group |
| `create_shift` | Create a shift on a group |
| `add_shift_member` | Add a member to a shift |
| `create_temporary_absence` | Create a temporary absence |
| `delete_shift` | Delete a shift |
| `update_shift` | Update a shift |
| `get_temporary_absences` | Get temporary absences |
