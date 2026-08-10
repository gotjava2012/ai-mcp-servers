# AI MCP Servers

A collection of [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) servers with a **gateway** that orchestrates them all through a single entry point. Designed for AI coding assistants like Kiro CLI.

**237 tools** across 14 servers. All stdio transport — no Docker, no HTTP, no ports.

## Architecture

| Layer | Component | Description |
|-------|-----------|-------------|
| **Client** | IDE / kiro-cli | Connects to gateway via stdio (stdin/stdout) |
| **Gateway** | MCP Gateway | Single entry point — routes tool calls to child servers |
| | ↳ Circuit Breaker | Per-server fault isolation — prevents cascading failures |
| | ↳ Health Check | Pings each child every 60s, auto-reconnects on death (3 retries, 5s) |
| | ↳ Credential Validation | Re-validates credentials every 30 min |
| | ↳ Rate Limiting | Default 15 calls/min per tool, lower for destructive ops |
| | ↳ Retry with Backoff | 2 retries at 1s → 2s for timeouts, 503s, 429s |
| | ↳ Audit Logging | All tool calls logged with timestamp and caller |
| | ↳ Middleware Pipeline | Pre/post hooks for validation, context injection, caching, redaction |
| | ↳ Token Router | Compresses large responses via local Ollama before returning to expensive LLM |
| **Servers** | 13 MCP servers | All stdio transport, all in `packages/*/dist/` |
| | Jira | Issues, search (JQL), transitions, comments, bulk create |
| | Git / GitHub | Local git ops + GitHub API (PRs, actions, code search) |
| | Dynatrace | Problems, logs (OAuth2), metrics, events, entities, SLOs |
| | Veracode | SAST/SCA findings, policy compliance, scan status |
| | Confluence | Pages (CQL search), spaces, child pages, comments |
| | Postman | Collections, test suites, environments, run requests |
| | EKS / AWS | Clusters, pods, deployments, ECR, VPCs, CloudWatch, Argo CD |
| | Helm | Releases, values, rollback, template |
| | Oracle Banner | SQL queries with IRS Pub 1075 FTI protection |
| | ServiceNow | Incidents, changes, problems (OAuth2) |
| | Spring | Project scaffolding, deps, generators, build/run |
| | xMatters | On-call, groups, shifts, absences, escalations |
| | Octopus Deploy | Projects, deployments, releases (read-only) |
| | Kafka | Topics, consume, consumer groups, lag, message search (Confluent Cloud) |
| | GitHub Security | Code scanning, secret protection, Dependabot, notifications (official GitHub MCP) |
| **Background** | LaunchAgents | Run independently of IDE sessions |
| | Profile Agent | Analyzes sessions → builds user profile + learned rules |
| | Monitor Agent | Polls pipelines/ECS/Jira, sends macOS notifications |
| | Task Tracker | TTL-based active tasks with success-check commands |
| **Skills** | Engineering Workflows | Structured agent behaviors loaded into Kiro CLI |
| | ↳ `/tdd` | Test-driven development loop (red → green → refactor) |
| | ↳ `/diagnosing-bugs` | Feedback loop → reproduce → hypothesize → fix |
| | ↳ `/triage` | Issue state machine (needs-triage → ready-for-agent → done) |
| | ↳ `/improve-codebase-architecture` | Visual HTML report of deepening opportunities |
| | ↳ `/grill-with-docs` | Relentless interview + ADRs/glossary creation |
| | ↳ `/to-prd` → `/to-issues` → `/implement` | Idea → PRD → vertical-slice issues → TDD build |
| | ↳ `/prototype` | Throwaway UI variations or terminal state machines |
| | ↳ SkillSpector | NVIDIA security scanner — blocks risky skill installs |
| **Security** | Guardrails | Defense-in-depth across the stack |
| | ↳ SkillSpector Gate | Scans skills before install, blocks risk score > 40 |
| | ↳ Destructive Op Blocker | Pre-hook blocks delete/reset without confirmation |
| | ↳ Rate Limiting | Per-tool sliding window (15/min default, 5/min for writes) |
| | ↳ Secret Redaction | Post-hook strips tokens/passwords from responses |
| | ↳ Audit Trail | Every tool call logged with args, status, duration |
| | ↳ Parameterized Queries | Oracle Banner uses bind variables (no SQL injection) |
| | ↳ Credential Isolation | Per-server env vars from macOS Keychain |

### Request Flow (detailed)

Every `callTool` traverses this pipeline in `gateway/src/gateway.ts`. Each numbered step can short-circuit the remaining ones:

```
┌─────────────────────────────────────────────────────────────────────┐
│  IDE / kiro-cli  ──stdin/stdout──▶  MCP Gateway                     │
└─────────────────────────────────────────────────────────────────────┘
         │                                                         ▲
         ▼                                                         │
 ① Route lookup (routeMap by tool name)                            │
         │                                                         │
 ② Lazy spawn? If server not yet started → connectChild()          │
         │                                                         │
 ③ Pre-hooks pipeline                                              │
    ├─ Dynatrace env default (injects env:"nonprod")               │
    ├─ Jira project default (prepends project=ENG02)               │
    ├─ Cache check (returns cached result → skip to ⑩)             │
    └─ Destructive op blocker (blocks delete/reset → ⑩)            │
         │                                                         │
 ④ Rate limit check (per-tool sliding window, 60s)                 │
         │                                                         │
 ⑤ Circuit breaker gate (open → reject with cooldown timer)        │
         │                                                         │
 ⑥ callWithRetry (2 attempts, exponential backoff 1s→2s)           │
    └─ Forwards to child server via stdio                          │
         │                                                         │
 ⑦ On failure: recordFailure() → reconnectChild() → retry once    │
         │                                                         │
 ⑧ Post-hooks pipeline                                             │
    ├─ Cache store (caches read-only responses, 5 min TTL)         │
    ├─ Jira link injection (appends clickable URL)                 │
    └─ Secret redaction (strips passwords/tokens/keys)             │
         │                                                         │
 ⑧½ Token Router (local LLM)                                       │
    └─ If response > 2KB & summarizable → compress via Ollama      │
         │                                                         │
 ⑨ recordSuccess() (resets circuit breaker)                        │
         │                                                         │
 ⑩ Audit log (tool, server, sanitized args, status, duration)      │
         └─────────────────────────────────────────────────────────┘
```

```mermaid
sequenceDiagram
    participant Agent as IDE / kiro-cli
    participant GW as Gateway
    participant Hooks as Middleware
    participant Server as Child Server

    Agent->>GW: callTool("jira_create_issue", {...})
    GW->>GW: ① Route lookup
    GW->>GW: ② Lazy spawn (if first call)
    GW->>Hooks: ③ Pre-hooks (defaults, cache, block)
    Hooks-->>GW: args modified / blocked / cache hit
    GW->>GW: ④ Rate limit check
    GW->>GW: ⑤ Circuit breaker gate
    GW->>Server: ⑥ callWithRetry → forward via stdio
    Server->>Server: Execute (API call)
    Server-->>GW: Result
    GW->>Hooks: ⑧ Post-hooks (cache, links, redact)
    Hooks-->>GW: processed result
    GW->>GW: ⑨ Record success / ⑩ Audit log
    GW-->>Agent: Response

    Note over GW,Server: On failure (⑦)
    Server--xGW: Error / timeout
    GW->>GW: Record failure (circuit breaker)
    GW->>Server: Reconnect (2 retries, 2s delay)
    Server-->>GW: Reconnected ✓
    GW->>Server: Retry the call
    Server-->>GW: Result
    GW-->>Agent: Response
```

### Lazy Spawn

Servers marked `"lazy": true` in `mcp-gateway.json` register tool stubs without spawning a process. The actual server starts on first tool call (step ②). This keeps gateway startup fast — only frequently-used servers start eagerly.

### Token-Saving Layer (Local LLM)

The gateway includes an **Ollama-powered token router** that reduces expensive LLM token usage by handling "grunt work" locally. This sits between the post-hooks and the final response — large tool outputs get summarized by a fast local model before being sent back to the expensive LLM (Kiro).

**How it works:**

```
Tool Response (e.g. 15,000 char Jira search) 
    │
    ▼
┌─────────────────────────────────────┐
│  Classifier                         │
│  • Is response > 2KB?              │
│  • Is it from a summarizable tool? │
│  • Is it an error? (never touch)   │
└──────────────┬──────────────────────┘
               │
    ┌──────────┴──────────┐
    │                     │
    ▼                     ▼
 PASSTHROUGH          SUMMARIZE
 (small/errors/       (local Ollama)
  write results)       │
    │                  ▼
    │          ┌─────────────────┐
    │          │ qwen3:8b / gemma4│
    │          │ ~2-5s locally    │
    │          └────────┬────────┘
    │                   │
    ▼                   ▼
┌────────────────────────────────────┐
│  Response to expensive LLM (Kiro)  │
│  Original: 15,000 chars            │
│  Compressed: ~2,000 chars          │
│  Tokens saved: ~3,250              │
└────────────────────────────────────┘
```

**What goes to the local LLM (grunt work):**
- Summarizing large search results (Jira, Confluence, ServiceNow, GitHub)
- Compressing verbose log output (pod logs, git diff, audit events)
- Condensing list responses (deployments, entities, findings)

**What stays with the expensive LLM (Kiro):**
- Error responses (need reasoning to diagnose)
- Small responses (< 2KB — not worth the latency)
- Write operation results (exact confirmation needed)
- Multi-step planning and code generation

**Configuration** (`.env` or environment variables):

| Variable | Default | Description |
|----------|---------|-------------|
| `LOCAL_LLM_ENABLED` | `true` | Master switch — set `false` to disable |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server URL |
| `OLLAMA_MODEL` | `qwen3:8b` | Model for local inference |
| `LOCAL_LLM_TIMEOUT_MS` | `15000` | Abort local call after this |
| `LOCAL_LLM_MIN_SIZE` | `2000` | Skip summarization below this size |
| `LOCAL_LLM_VERBOSE` | `false` | Log per-call savings to stderr |

**Prerequisites:**
1. Install [Ollama](https://ollama.com)
2. Pull a model: `ollama pull qwen3:8b` (5.2 GB, fast inference)
3. Start Ollama: `ollama serve` (or it auto-starts on macOS)

**Graceful degradation:** If Ollama isn't running, all responses pass through unchanged — zero impact on functionality.

**Session stats** are logged on gateway shutdown showing total tokens saved:
```
[token-router] Session stats: 47/120 responses compressed locally, ~12,400 tokens saved, 0 errors, avg 2100ms local latency
```

## Project Structure

```
ai-mcp-servers/
├── gateway/                    # Gateway orchestrator (TypeScript)
│   ├── src/gateway.ts          # Main entry — routing, middleware, resilience
│   └── test/                   # Integration + resilience + smoke tests
├── packages/                   # All servers & tools (v3 — TypeScript + SDK)
│   ├── sdk/                    # @mcp/sdk shared library
│   ├── jira-server/
│   ├── git-server/
│   ├── dynatrace-server/
│   ├── veracode-server/
│   ├── confluence-server/
│   ├── postman-server/
│   ├── eks-server/
│   ├── helm-server/
│   ├── oracle-banner-server/
│   ├── servicenow-server/
│   ├── spring-server/
│   ├── prisma-server/
│   ├── kafka-server/
│   ├── xmatters-server/
│   ├── skills/                 # Matt Pocock engineering skills (TDD, triage, architecture)
│   ├── local-llm/             # Ollama token-saving router (summarizes before expensive LLM)
│   ├── codebase-memory-mcp/    # Knowledge graph code indexer (Go/C++)
│   └── skillspector/           # NVIDIA security scanner for AI skills (Python)
├── profile-agent/              # Background: learns user preferences from sessions
│   ├── analyze.js              # Session parser, pattern extractor, profile generator
│   └── intelligence.js         # Learning module: workflow prediction, affinity decay
├── monitor-agent/              # Background: polls systems, sends macOS notifications
├── scripts/                    # CLI utilities and setup automation
│   ├── setup-tools.sh          # Install skills + codebase-memory + skillspector
│   ├── install-skill.sh        # Security-gated skill installation
│   └── ...                     # doctor, status, logs, catalog, wizard, etc.
├── steering/                   # Shared context documents for agents
├── mcp-gateway.json            # Gateway configuration (server registry)
├── install.sh                  # One-command setup
├── migrate.sh                  # v2 → v3 migration
└── preflight.sh                # Credential validation (runs at gateway startup)
```

> **Note:** Legacy top-level `*-mcp-server/` directories exist as compatibility shims. All active code lives in `packages/`.

## Gateway Middleware

The gateway runs a pre/post hook pipeline on every tool call:

**Pre-hooks** (run before the call):
| Hook | What it does |
|------|-------------|
| Dynatrace env default | Auto-injects `env: "nonprod"` if not specified |
| Jira project default | Auto-adds `project = ENG02` to searches without a project |
| Response cache | Returns cached results for read-only tools (5 min TTL) |
| Destructive op blocker | Blocks `jira_delete_issue`, `k8s_delete_resource`, `git_reset` |

**Post-hooks** (run after the call):
| Hook | What it does |
|------|-------------|
| Cache store | Caches successful read-only responses |
| Jira search links | Appends clickable Jira URL to search results |
| Secret redaction | Strips passwords/tokens/keys from responses |

Add custom hooks in `gateway/src/gateway.ts` — push to `preHooks[]` or `postHooks[]`.

## Intelligence Module

The profile agent includes a learning system (`profile-agent/intelligence.js`) that improves over time:

| Feature | What it learns | How it helps |
|---------|---------------|-------------|
| Workflow sequences | Tool call chains (A→B→C) | Predicts next likely tool after 3+ observations |
| Correction memory | Wrong→right arg patterns | Auto-corrects repeated mistakes |
| Time-aware context | What you do at each hour | Surfaces relevant context by time of day |
| Project affinity decay | Recency-weighted repo engagement | Better "where did we leave off" answers |
| Failure pattern learning | Tool failures + retries | Stores fixes for repeated failures |
| Response preferences | Format requests (table, copy-paste, etc.) | Adapts output format after 3+ requests |
| Relationship graph | Tickets ↔ PRs ↔ repos co-mentions | Knows what's related without querying |

Data persists at `~/.ai-mcp-servers/intelligence.json`. The gateway reloads it every 5 minutes.

## Prerequisites

Before running `install.sh`, gather these credentials. The installer checks for them and reports what's missing.

| Variable | Where to get it |
|----------|----------------|
| `JIRA_BASE_URL` | `https://your-instance.atlassian.net` |
| `JIRA_EMAIL` | Your email |
| `JIRA_API_TOKEN` | [Atlassian API tokens](https://id.atlassian.com/manage-profile/security/api-tokens) |
| `CONFLUENCE_BASE_URL` | `https://your-instance.atlassian.net/wiki` |
| `CONFLUENCE_EMAIL` | Your email |
| `CONFLUENCE_API_TOKEN` | Same as Jira API token |
| `GITHUB_TOKEN` | [GitHub PAT](https://github.com/settings/tokens) — needs `repo` scope |
| `DYNATRACE_NONPROD_BASE_URL` | Dynatrace nonprod tenant URL (e.g. `https://xxx.live.dynatrace.com`) |
| `DYNATRACE_NONPROD_API_TOKEN` | Dynatrace Access Token with API v2 scopes |
| `DYNATRACE_PROD_BASE_URL` | Dynatrace prod tenant URL |
| `DYNATRACE_PROD_API_TOKEN` | Dynatrace Access Token for prod |
| `VERACODE_API_ID` | Veracode → Profile → API Credentials |
| `VERACODE_API_KEY` | Veracode → Profile → API Credentials |
| `POSTMAN_API_KEY` | [Postman API keys](https://web.postman.co/settings/me/api-keys) |
| `XMATTERS_BASE_URL` | Your xMatters instance URL |
| `XMATTERS_USERNAME` | xMatters username |
| `XMATTERS_PASSWORD` | xMatters password |
| `SNOW_INSTANCE_URL` | ServiceNow instance (e.g. `https://your-instance.service-now.com`) |
| `SNOW_USERNAME` | ServiceNow username |
| `SNOW_PASSWORD` | ServiceNow password |
| `ORACLE_USER` | Oracle DB username |
| `ORACLE_PASSWORD` | Oracle DB password |
| `OCTOPUS_SERVER_URL` | Octopus Deploy URL (e.g. `https://your-instance.octopus.app/`) |
| `OCTOPUS_API_KEY` | Octopus Deploy → Profile → API Keys |
| `KAFKA_BROKERS` | Confluent Cloud bootstrap servers (comma-separated) |
| `CONFLUENT_API_KEY` | Confluent Cloud → API Keys |
| `CONFLUENT_API_SECRET` | Confluent Cloud → API Keys |
| `SCHEMA_REGISTRY_URL` | Confluent Schema Registry endpoint |

**Store secrets in macOS Keychain, not plaintext:**

```bash
# Store
security add-generic-password -a "$USER" -s "jira-api-token" -w "<your-token>" -U

# Reference in ~/.zshrc
export JIRA_API_TOKEN="$(security find-generic-password -a "$USER" -s "jira-api-token" -w)"
```

> **⚠️ Prisma Cloud tokens expire after 1 hour.** Re-generate from Prisma Cloud console (Settings → Access Keys) when expired. The console URL is: `https://us-east1.cloud.twistlock.com/us-2-158284817`

Not all servers are required — the gateway starts whatever has valid credentials and skips the rest.

## Quick Start

```bash
git clone git@github.com:gotjava2012/ai-mcp-servers.git
cd ai-mcp-servers
npm run setup           # install dependencies + build all servers
npm run setup:wizard    # interactive credential setup (validates + stores in Keychain)
npm start               # launch the gateway
```

The wizard walks you through each server, validates credentials in real-time, and stores secrets in macOS Keychain. Skip any servers you don't need — the gateway starts whatever is configured.

**macOS users:** Optionally run `npm run setup:macos` to install background agents and register the gateway with your IDE.

### Available Commands

| Command | What it does |
|---------|-------------|
| `npm run setup` | Full install + build + credential check |
| `npm run setup:wizard` | Interactive credential setup — prompts, validates, stores in Keychain |
| `npm run setup:macos` | Configure MCP gateway, install LaunchAgents |
| `npm run setup:tools` | Install skills, codebase-memory-mcp, and SkillSpector |
| `npm start` | Start the gateway |
| `npm run demo` | Test connections — runs safe read-only calls, shows real output |
| `npm run status` | Dashboard — calls today, errors, last activity per server |
| `npm run logs` | Tail audit log with color. Options: `--server jira --status error -f` |
| `npm run update` | Pull latest + rebuild + verify (one command) |
| `npm run doctor` | Full healthcheck — build, config, credentials, gateway smoke test |
| `npm run repair` | Detect and fix corrupted steering files (restores from backup) |
| `npm run catalog` | Print all registered tools with descriptions |
| `npm run completions` | Generate zsh tab completions for tool names |
| `npm run prs` | Cross-repo PR dashboard — approvals, CI status, blockers at a glance |
| `npm run standup` | Auto-generate standup from git/Jira/PR activity. Use `--days=3` for Mondays |
| `npm run preflight` | Check which servers have valid credentials |
| `npm run dt:login` | Dynatrace SSO login (opens browser, stores OAuth token) |
| `npm run dt:login:prod` | Dynatrace SSO login for prod environment |
| `npm run dt:login:nonprod` | Dynatrace SSO login for nonprod environment |
| `npm test` | Run all tests (gateway integration + resilience + middleware) |
| `npm run build` | Build SDK → all servers → gateway |
| `npm run clean` | Remove all build artifacts and node_modules |
| `npm run uninstall` | Full clean removal of all persisted state/caches/configs |

> **macOS users:** After `npm run setup`, run `npm run setup:macos` to install background agents and register the gateway with your IDE.

### Manual Build (if needed)

```bash
npm install              # Install all workspace dependencies
npm run build:sdk        # Build SDK first (others depend on it)
npm run build:servers    # Build all 12 servers
npm run build:gateway    # Build gateway
```

## Usage

### Gateway (recommended)

The gateway spawns all child servers and exposes their tools through a single MCP connection.

Add to `~/.kiro/settings/mcp.json`:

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

Tools are exposed as `{toolName}` (no prefix by default). Examples: `jira_create_issue`, `search_logs`, `gh_pr_list`.

### Individual Servers (standalone)

Use any server independently:

```json
{
  "mcpServers": {
    "jira": {
      "command": "node",
      "args": ["/path/to/ai-mcp-servers/packages/jira-server/dist/index.js"]
    }
  }
}
```

## HTTP Transport (Team-Shared Access)

Run the gateway as an HTTP service so anyone on the team can use all 243 tools without local installation.

```bash
# Local (no Docker)
node gateway/dist/http-server.js mcp-gateway.json --port=3100

# With auth
MCP_HTTP_TOKEN=your-secret node gateway/dist/http-server.js

# Docker (includes Langfuse observability)
docker compose -f docker-compose.http.yml up
```

### Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Gateway health + server statuses |
| GET | `/tools` | List all available tools |
| POST | `/tools/:toolName` | Call a tool (JSON body = arguments) |
| GET | `/status` | Call stats, uptime, error counts |

### Example

```bash
curl -X POST http://localhost:3100/tools/jira_search \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $MCP_HTTP_TOKEN" \
  -d '{"jql":"project=ENG02 ORDER BY updated DESC","maxResults":5}'
```

| Variable | Description |
|----------|-------------|
| `MCP_HTTP_PORT` | Port to listen on (default: 3100) |
| `MCP_HTTP_TOKEN` | Bearer token for auth (optional — open if unset) |

## Observability (Langfuse)

When running via Docker Compose, [Langfuse](https://langfuse.com) provides full observability into every tool call — traces, timing, inputs/outputs, and error rates.

- **Dashboard:** `http://localhost:3030`
- **Auto-traces:** Every `POST /tools/:name` call is captured with input, output, and duration
- **Optional:** If `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` are not set, tracing is silently disabled

| Variable | Description |
|----------|-------------|
| `LANGFUSE_PUBLIC_KEY` | Project public key (from Langfuse settings) |
| `LANGFUSE_SECRET_KEY` | Project secret key (from Langfuse settings) |
| `LANGFUSE_BASE_URL` | Langfuse URL (default: `http://localhost:3030`) |

First run: open `http://localhost:3030`, create an account, create a project, and copy the API keys into your `.env`.

## Lazy Loading (Cold/Warm Servers)

Servers are **cold by default** — tool definitions are registered at startup from cached metadata in `mcp-gateway.json`, but no process is spawned. On first tool call, the server goes **warm** (process starts, ~850ms) and stays running for the session.

- **Startup time**: ~1.3s (vs ~15s when all servers start eagerly)
- **237 tools** registered instantly from cached metadata
- **Zero overhead** for servers you don't touch in a session
- Servers that fail to start return a clear error without affecting others

To force a server to start eagerly, remove `"lazy": true` from its entry in `mcp-gateway.json`.

## Resilience & Error Handling

- **Global crash handlers** — `unhandledRejection` and `uncaughtException` logged to stderr (never fail silently)
- **Circuit breaker** — 5 consecutive failures opens the circuit for 2 minutes
- **Reconnect on death** — if a child server crashes mid-session, gateway reconnects (2 attempts, 2s delay) and retries the call
- **Timeout protection** — HTTP calls timeout at 15s with 1 retry (max 31s total), well within MCP's 60s protocol limit
- **Rate limiting** — default 15 calls/min per tool, lower for destructive operations

## Repair & Recovery

```bash
npm run repair              # Auto-fix corrupted steering files from backup
npm run repair -- --force   # Reset corrupted state aggressively
```

The profile-agent keeps a backup of steering files before every write. If corruption is detected, `repair` restores from the latest good backup automatically.

## Uninstall (Clean Removal)

Previous installs left orphaned state in 7 locations. The uninstall script removes everything:

```bash
npm run uninstall -- --dry-run        # Preview what would be removed
npm run uninstall                     # Full removal
npm run uninstall -- --keep-keychain  # Remove everything except credentials
```

What it removes:
- LaunchAgents (profile-agent, monitor-agent, auto-update)
- `~/.ai-mcp-servers/` (audit logs, intelligence, state, backups)
- `~/.kiro/steering/user-profile.md` and `auto-learned-rules.md`
- `~/.mcp-auth/` (OAuth token cache)
- `~/.npm/_npx/` (cached npx packages)
- Build artifacts (dist/, node_modules/)
- macOS Keychain entries (50 keys — skipped with `--keep-keychain`)

## Oracle Banner Server (17 tools)

The Banner server provides both general Oracle database tools and Banner-specific assessment/student domain tools:

**General Database Tools** (SQLcl-style):
| Tool | Description |
|------|-------------|
| `run_sql` | Execute SELECT queries with bind variables |
| `run_dml` | Execute INSERT/UPDATE/DELETE with optional auto-commit |
| `list_tables` | List tables in a schema with row counts |
| `describe_table` | Column definitions for a table |
| `list_schemas` | List all database schemas |
| `get_indexes` | Index definitions with columns |
| `get_constraints` | FK/PK/unique constraints |
| `get_view_definition` | SQL source of a view |
| `explain_plan` | Execution plan for a query |
| `check_connection` | Test connectivity to dev/stage/prod |

**Banner Domain Tools** (assessment/student specific):
| Tool | Description |
|------|-------------|
| `lookup_student` | Find student by PIDM, Student ID, or email |
| `get_assessment_results` | Scores, status, dates for a student |
| `find_duplicate_scores` | Detect duplicate PIDM+title records |
| `get_assessment_items` | Item-level responses and scores |
| `search_assessments` | Search by title, date, score range |
| `count_assessments` | Monthly volume with pass/fail breakdown |
| `get_student_history` | Full assessment history for a student |

All queries use **bind variables** (no SQL injection). Multi-environment support with per-env credentials from keychain (`ORACLE_CONNECT_DEV`, `ORACLE_CONNECT_STAGE`, `ORACLE_CONNECT_PROD`).

## Servers

| Server | Package Path | Tools |
|--------|-------------|-------|
| Jira | `packages/jira-server/` | create_issue, search, transition, add_comment, bulk_create |
| Git/GitHub | `packages/git-server/` | gh_pr_list, gh_pr_create, gh_pr_merge, gh_pr_diff, gh_search_code |
| Dynatrace | `packages/dynatrace-server/` | search_logs, list_problems, get_problem, query_metrics, list_events |
| Veracode | `packages/veracode-server/` | scan_summary, list_findings, get_policy_status |
| Confluence | `packages/confluence-server/` | search_pages, get_page, create_page, update_page |
| Postman | `packages/postman-server/` | run_collection, generate_tests, list_collections |
| EKS | `packages/eks-server/` | list_pods, describe_pod, get_logs, list_deployments |
| Helm | `packages/helm-server/` | list_releases, get_values, rollback |
| Oracle Banner | `packages/oracle-banner-server/` | query, describe_table |
| ServiceNow | `packages/servicenow-server/` | create_incident, get_incident, resolve, search, changes, cmdb, problems, knowledge, major_incidents, security |
| Spring | `packages/spring-server/` | init, gen_entity, gen_controller, build, test |
| xMatters | `packages/xmatters-server/` | who_is_on_call, list_groups, send_event |
| Kafka | `packages/kafka-server/` | list_topics, consume, consumer_groups, lag, message_search |
| Prisma Cloud | `packages/prisma-server/` | scan_image, scan_iac, scan_serverless |
| Octopus | (npx @octopusdeploy/mcp-server) | list_projects, get_deployment, list_releases |
| GitHub Security | (npx @anthropic/github-mcp-server) | code_scanning, secret_protection, dependabot |

## Developer Tools & Skills

Bundled packages for code intelligence, engineering skills, and security scanning.

| Package | Path | Purpose |
|---------|------|---------|
| **Codebase Memory MCP** | `packages/codebase-memory-mcp/` | Knowledge graph code indexing — semantic search, call tracing, architecture overview, change detection |
| **Matt Pocock Skills** | `packages/skills/` | Engineering workflow skills for Kiro CLI — TDD, triage, domain modeling, architecture review, debugging |
| **SkillSpector (NVIDIA)** | `packages/skillspector/` | Security scanner for AI agent skills — blocks unsafe skill installations |

### Setup

```bash
npm run setup:tools
```

This installs:
- Skills to `~/.kiro/steering/skills/` (TDD, triage, diagnosing-bugs, improve-codebase-architecture, etc.)
- Codebase Memory MCP dependencies
- SkillSpector to `~/.skillspector-venv/`

### Installing New Skills (with Security Gate)

```bash
scripts/install-skill.sh <git-repo-url>
```

Scans skills with SkillSpector before installation. Blocks if risk score > 40 unless `--force` is passed.

### Engineering Skills

These skills define structured workflows that the agent follows when invoked. They live in `~/.kiro/steering/skills/` and are loaded by Kiro CLI.

**The Main Flow: idea → ship**

```
/grill-with-docs → /prototype (optional) → /to-prd → /to-issues → /implement
```

| Skill | Trigger | What it does |
|-------|---------|-------------|
| `/ask-matt` | "which skill should I use?" | Router — tells you which skill fits your situation |
| `/grill-with-docs` | "sharpen this plan" | Relentless interview about a design, creates ADRs and glossary as you go |
| `/grill-me` | "grill me on this" | Same interview but stateless (no codebase, no docs) |
| `/prototype` | "what should this look like?" / "does this logic work?" | Builds throwaway code — UI variations or terminal state machine |
| `/to-prd` | "write the PRD" | Synthesizes conversation into a PRD, publishes to issue tracker |
| `/to-issues` | "break this into stories" | Splits PRD into vertical-slice tracer-bullet issues |
| `/implement` | "build this" | TDD implementation from PRD/issues, commits to branch |
| `/tdd` | "test-first" / "red-green-refactor" | Test-driven development loop — one test at a time |
| `/diagnosing-bugs` | "debug this" / "it's broken" | Structured diagnosis: build feedback loop → reproduce → hypothesize → fix |
| `/triage` | "what needs attention?" | Moves issues through needs-triage → needs-info → ready-for-agent → done |
| `/codebase-design` | "improve this interface" | Vocabulary for deep modules — interface, seam, adapter, leverage, locality |
| `/improve-codebase-architecture` | "find deepening opportunities" | Scans codebase, produces visual HTML report of shallow→deep refactors |
| `/domain-modeling` | "define this term" | Maintains CONTEXT.md glossary and ADRs as decisions land |
| `/resolving-merge-conflicts` | merge/rebase conflict | Reads both sides, preserves intent, resolves without aborting |
| `/handoff` | "I need to continue in another session" | Compacts conversation into a markdown handoff doc |
| `/teach` | "teach me X" | Multi-session learning — lessons, quizzes, reference docs, spaced repetition |

**Productivity Skills:**

| Skill | What it does |
|-------|-------------|
| `/grilling` | The core interview engine used by grill-me and grill-with-docs |
| `/writing-great-skills` | Reference for writing predictable skills (glossary of terms) |
| `/handoff` | Compress context for another agent/session to continue |

**How skills work:**

1. Skills are markdown files with YAML frontmatter (name, description, trigger phrases)
2. Kiro CLI loads their metadata at startup and content on-demand (progressive disclosure)
3. Model-invoked skills fire automatically when the agent recognizes a trigger
4. User-invoked skills (`disable-model-invocation: true`) only fire when you type the name

**Setup for a new repo:**

```bash
/setup-matt-pocock-skills
```

This configures the issue tracker (GitHub/GitLab/local), triage labels, and domain doc layout that the other skills assume.

## Data & Persistence

All persistent state lives under `~/.ai-mcp-servers/`:

| File | Written by | Purpose |
|------|-----------|---------|
| `audit.log` | Gateway | Every tool call (rotates daily, 30-day retention) |
| `intelligence.json` | Profile Agent | Learned workflows, corrections, affinities |
| `active-tasks.json` | Monitor Agent | TTL-based tasks with success-check commands |

Agent-generated steering files:

| File | Written by | Purpose |
|------|-----------|---------|
| `~/.kiro/steering/user-profile.md` | Profile Agent | Session summaries, tool usage, failure rates |
| `~/.kiro/steering/auto-learned-rules.md` | Profile Agent | Corrections promoted to rules |

## Resilience

The gateway protects external services from overuse and handles transient failures automatically:

### Rate Limiting

Every tool is rate-limited per minute. Calls exceeding the limit return an error immediately (no queue).

| Tool | Limit |
|------|-------|
| Default (all tools) | 15/min |
| `jira_create_issue` | 10/min |
| `jira_bulk_create` | 3/min |
| `jira_delete_issue` | 5/min |
| `query` (Oracle) | 10/min |
| `snow_create_incident` | 5/min |
| `snow_update_record` | 10/min |
| `snow_resolve_incident` | 5/min |
| `k8s_delete_resource` | 5/min |
| `k8s_scale_deployment` | 5/min |

### Retry with Exponential Backoff

Transient failures are retried automatically:
- **Max retries:** 2 (initial attempt + 1 retry)
- **Backoff:** 1s → 2s (exponential)
- **Retryable errors:** timeouts, ECONNRESET, 503, 429, rate limit errors
- **Non-retryable:** 4xx auth/validation errors fail immediately
- **Post-retry:** If retry fails, attempts full server reconnect before giving up

### Circuit Breaker

Per-server fault isolation:
- Opens after **5** consecutive failures
- Cooldown: **2 minutes** before allowing a test call (half-open state)
- Half-open: allows one call through — success resets the breaker, failure re-opens it
- Prevents one broken server from affecting others
- When open, returns actionable error: retry countdown + suggests `npm run doctor`

### Health Check & Auto-Healing

- Pings each child server every 60s (calls `listTools` as lightweight probe)
- Failed servers are marked unhealthy and skipped
- Auto-heal loop retries unhealthy servers every 60s (2 retries, 2s delay between attempts)
- First heal attempt runs 5s after startup (handles late env var availability)
- On reconnect failure: runs `diagnose.js --fix --quiet` to attempt auto-repair

### Credential Validation

The gateway proactively detects expired credentials:
- Validates Jira, ServiceNow, and Dynatrace tokens at startup (2s delay)
- Re-validates every **30 minutes**
- Warnings logged to stderr (non-blocking — gateway continues with valid servers)
- Expired credentials show as warnings, not hard failures — server stays registered for retry

### Audit Logging

Every tool call is logged to `~/.ai-mcp-servers/audit.log`:
- Timestamp, user, tool name, server, sanitized args, status, duration
- **Token redaction:** any arg key matching `password|secret|token|key|credential|authorization` is replaced with `[REDACTED]`
- **Daily rotation:** logs rotate at midnight, 30-day retention (older files auto-deleted)
- Location: `~/.ai-mcp-servers/audit.log` (current), `audit.log.YYYY-MM-DD` (archived)

### Graceful Shutdown

On `SIGTERM` or `SIGINT`:
1. Stops accepting new calls
2. Closes all child server connections cleanly
3. Exits with code 0

This ensures no orphaned child processes when the gateway is stopped or restarted.

## Background Agents

### Profile Agent

Runs on every Kiro CLI session start and every 60s via launchd. Analyzes session history to build a user profile with:
- Recent session summaries (so the agent knows "where we left off")
- Tool usage patterns and failure rates
- Communication style preferences
- Corrections and learned rules

**Output:** `~/.kiro/steering/user-profile.md` and `~/.kiro/steering/auto-learned-rules.md`

**LaunchAgent:** `~/Library/LaunchAgents/com.ai-mcp-servers.profile-agent.plist`

### Monitor Agent

Polls external systems for state changes and sends macOS notifications. Tracks:
- Pipeline executions (CodePipeline status changes)
- Active tasks with TTL and success-check commands
- Deployment completions

**Task file:** `~/.ai-mcp-servers/active-tasks.json`

**LaunchAgent:** `~/Library/LaunchAgents/com.mcp-tools.monitor-agent.plist`

## SDK Pattern (v3)

Every server extends `McpServer` from the shared SDK:

```typescript
import { SlyMcpServer, z, http } from "@mcp/sdk";

class MyServer extends SlyMcpServer {
  constructor() {
    super({ name: "my-server", requiredEnv: ["MY_TOKEN"] });
    this.registerTools();
  }

  private registerTools() {
    this.tool({
      name: "my_tool",
      description: "Does something useful",
      schema: { input: z.string().describe("The input") },
      handler: async ({ input }) => {
        const response = await http.get(`https://api.example.com/${input}`, myHeaders);
        return response.json();
      },
    });
  }
}

new MyServer().start();
```

**SDK provides:**
- `McpServer` — base class with startup validation, tool registration, error handling
- `z` — Zod schemas for tool parameters (type-safe)
- `http` / `request` — fetch with auto-retry (2x on 5xx), timeout, JSON parsing
- `keychainGet` / `atlassianAuth` / `bearerToken` / `basicAuth` / `validateCredential` — credential helpers
- `Logger` — structured stderr logging (stdout reserved for MCP protocol)

## Adding a New Server

1. Create `packages/my-server/` with `src/index.ts` and `package.json`
2. Add `@mcp/sdk` as a dependency
3. Extend `McpServer` and register tools
4. Add the workspace to `build:servers` in root `package.json`
5. Build: `npm run build`
6. Add entry to `mcp-gateway.json`:
   ```json
   {
     "name": "my-server",
     "command": "node",
     "args": ["packages/my-server/dist/index.js"],
     "toolPrefix": "",
     "lazy": false
   }
   ```
7. Restart gateway: `npm start`

### `mcp-gateway.json` Schema

The gateway config is an array of server definitions. Each server supports:

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Identifier used in logs and diagnostics |
| `command` | string | Executable to spawn (`node`, `npx`, etc.) |
| `args` | string[] | Arguments passed to command |
| `env` | object | Extra environment variables for the child process |
| `toolPrefix` | string | Prefix added to tool names (`""` = no prefix, default = server name) |
| `lazy` | boolean | If `true`, server spawns on first call instead of at startup |
| `tools` | array | Tool stubs for lazy servers (name + description + inputSchema) |

## Migration (v2 → v3)

```bash
./migrate.sh
```

What it does:
1. Detects current version (v1/v2/v3)
2. Backs up current state
3. Pulls latest code
4. Installs SDK + all server packages
5. Builds everything
6. Creates compatibility shims for old paths
7. Runs diagnostic to validate
8. Rolls back on any failure

## Testing

```bash
npm test                                    # Gateway integration tests (16 tests)
npx tsx gateway/test/middleware.ts          # Middleware hook tests (11 tests)
node profile-agent/test.intelligence.js     # Intelligence module tests (14 tests)
```

| Suite | What it tests |
|-------|--------------|
| Gateway Integration | Tool routing, error handling, reconnection, unknown tools |
| Middleware Hooks | Dynatrace defaults, Jira defaults, destructive blocking, secret redaction |
| Intelligence Module | Workflow learning, project affinity, preferences, relationship graph |

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Server not connecting | Run `./install.sh` — check credential report |
| Tool not found | Restart gateway (kill process, relaunch from IDE) |
| Stale tools after update | Gateway auto-reconnects; if stuck, restart |
| Permission denied | `chmod +x install.sh migrate.sh preflight.sh` |
| Prisma token expired | Re-generate from Prisma console (tokens last 1 hour) |

### Diagnostics

```bash
node diagnose.js          # Check all servers, credentials, connectivity
./preflight.sh            # Validate env vars only
```

## Auto-Updates

The `auto-update.plist` LaunchAgent pulls the latest code and rebuilds on a schedule. Manual update:

```bash
git pull && ./install.sh
```

## License

This project is licensed under the [Elastic License 2.0 (ELv2)](LICENSE).

You may use, copy, distribute, and modify this software subject to the limitations in the license. **You may not provide this software to third parties as a hosted or managed service.**

Third-party components in `packages/codebase-memory-mcp`, `packages/skillspector`, and `packages/skills` retain their original licenses (MIT, Apache-2.0).
