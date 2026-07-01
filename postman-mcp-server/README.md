# Postman MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/postman-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Manage Postman collections, test suites, environments, and run API tests (13 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `POSTMAN_API_KEY` | Yes | [Postman API key](https://web.postman.co/settings/me/api-keys) |

## Tools (13)

| Tool | Description |
|------|-------------|
| `list_workspaces` | List all Postman workspaces |
| `list_collections` | List collections, optionally filtered by workspace ID |
| `get_collection` | Get full collection detail including requests and tests |
| `create_test_suite` | Create a collection as a test suite with folders, requests, test scripts, and optional OAuth2 auth |
| `add_request_to_collection` | Add a new request with test scripts to an existing collection |
| `get_bearer_token` | Fetch an OAuth2 bearer token using client_credentials grant |
| `generate_test_script` | Generate a Postman test script (pm.test blocks) |
| `list_environments` | List Postman environments, optionally by workspace |
| `create_environment` | Create a Postman environment with variables |
| `delete_collection` | Delete a Postman collection |
| `list_tests` | List all requests and their test assertions in a collection |
| `run_request` | Execute a single request from a collection and return the response |
| `run_collection` | Run all requests in a collection sequentially and return results |
