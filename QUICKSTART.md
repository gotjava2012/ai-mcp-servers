# QUICKSTART

## Prerequisites

- macOS
- Node.js 20+
- Environment variables for each server (run `npm run preflight` to check)

## Install

```bash
git clone git@github.com:gotjava2012/ai-mcp-servers.git && cd ai-mcp-servers
npm run setup           # install + build
npm run setup:wizard    # configure credentials (interactive)
npm start               # launch gateway
```

The wizard prompts for each credential, validates it immediately, and stores secrets in macOS Keychain. Takes about 5 minutes.

That's it. The script installs deps, builds the gateway, checks credentials, generates your MCP config, and sets up auto-updates.

## 10 Things You Can Ask

| # | Prompt |
|---|--------|
| 1 | "Search Jira for open bugs assigned to me in project CORE" |
| 2 | "Show Dynatrace errors for payment-service in the last 2 hours" |
| 3 | "Who is on call right now in xMatters for the Platform group?" |
| 4 | "Run a Veracode scan summary for the student-api repo" |
| 5 | "Create a Jira story: 'Add retry logic to enrollment endpoint'" |
| 6 | "Query Oracle Banner for students enrolled in CS101 this term" |
| 7 | "Show me the git log for the last 5 commits on main in student-api" |
| 8 | "Find Confluence pages about deployment runbooks" |
| 9 | "List EKS pods in the prod-us-east cluster that are CrashLooping" |
| 10 | "Generate Postman tests for the /api/v1/users endpoint" |

## Common Workflows

**Investigate a production issue:**
> "Check Dynatrace for errors on enrollment-service, then search Jira for related tickets"

**Check who's on call:**
> "Who is on call in xMatters for the Infrastructure team?"

**Find vulnerabilities:**
> "Show Veracode findings for student-portal with severity High or Critical"

**Create a Jira story:**
> "Create a story in PROJECT: title 'Fix timeout on /grades endpoint', priority High"

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Server not connecting | Run `npm run preflight` — check which env vars are missing |
| Tool not found | Restart the gateway: kill the process and relaunch via your IDE |
| Stale tools after update | The gateway auto-reconnects; if stuck, restart it |
| Build failed | Run `npm run clean && npm run setup` |

## Architecture

| Layer | Component | Description |
|-------|-----------|-------------|
| **Client** | IDE / kiro-cli | Connects to gateway via stdio |
| **Gateway** | MCP Gateway | Routes tool calls, circuit breaker, health checks (60s), rate limiting, audit logging |
| **Servers** | | |
| | Jira | Issues, search, transitions, comments, bulk create |
| | Git / GitHub | Local git + GitHub API (PRs, actions, search) |
| | Dynatrace | Problems, logs, metrics, events, entities |
| | Veracode | SAST/SCA findings, policy compliance |
| | Confluence | Pages, search, spaces |
| | Postman | Collections, test suites, run requests |
| | EKS / AWS | Clusters, pods, deployments, ECR, CloudWatch |
| | Helm | Releases, values, rollback |
| | Oracle Banner | SQL queries with FTI protection |
| | ServiceNow | Incidents, changes, problems |
| | Spring | Project scaffolding, deps, build |
| | xMatters | On-call, groups, shifts, absences |
| | Octopus Deploy | Projects, deployments, releases |
| **Background** | | |
| | Profile Agent | Learns preferences from session history → steers future responses |
| | Monitor Agent | Polls pipelines/services, sends macOS notifications |
| | Task Tracker | TTL-based active tasks with success-check polling |

## Setup Flow

```mermaid
flowchart TD
    A[Clone repo] --> B[Run ./install.sh]
    B --> C{Credentials<br/>check}
    C -->|All set| D[✅ Ready to use]
    C -->|Missing| E[Add to macOS Keychain]
    E --> F[Re-run ./install.sh]
    F --> D
    D --> G[Start IDE / kiro-cli]
    G --> H[Ask questions naturally]

    style D fill:#27ae60,color:#fff
    style C fill:#f39c12,color:#fff
```

## Self-Healing

```mermaid
flowchart LR
    A[Tool call] --> B{Server<br/>alive?}
    B -->|Yes| C[Execute & return ✓]
    B -->|No| D[Reconnect<br/>3 retries · 5s delay]
    D -->|Success| C
    D -->|Fail| E[Error + skip server]
    F[Health check<br/>every 60s] -.-> B

    style C fill:#27ae60,color:#fff
    style E fill:#e74c3c,color:#fff
    style B fill:#f39c12,color:#fff
```

The gateway spawns each child server as a subprocess, aggregates their tools, and routes calls. If a child dies, it auto-reconnects (3 retries, 5s delay).
