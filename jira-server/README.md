# Jira MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/jira-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Jira Cloud issue management — search, create, transition, comment, link, bulk create (12 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `JIRA_BASE_URL` | Yes | e.g. `https://your-instance.atlassian.net` |
| `JIRA_EMAIL` | Yes | Your Atlassian email |
| `JIRA_API_TOKEN` | Yes | [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens) |

## Tools (12)

| Tool | Description |
|------|-------------|
| `jira_search` | Search issues with JQL |
| `jira_get_issue` | Get full issue details by key (includes comments) |
| `jira_create_issue` | Create a new issue with custom fields |
| `jira_update_issue` | Update fields on an existing issue |
| `jira_transition` | Move issue to a new status |
| `jira_add_comment` | Add a comment to an issue |
| `jira_assign` | Assign an issue to a user |
| `jira_bulk_create` | Create multiple issues in one call (up to 50) |
| `jira_link_issues` | Create a link between two issues |
| `jira_list_link_types` | List available link types |
| `jira_search_users` | Search for users by name or email |
| `jira_get_create_meta` | Get required/available fields for creating issues |
| `jira_list_projects` | List all accessible projects |
| `jira_delete_issue` | Delete an issue by key |
