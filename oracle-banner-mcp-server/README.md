# Oracle Banner MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/oracle-banner-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

A custom MCP server for querying Oracle Banner with **FTI data protection** baked in at the server level.

## Security Model

Enforces IRS Publication 1075 compliance by blocking access to Federal Tax Information (FTI) before queries reach the database.

### Defense Layers

| Layer                     | What It Does                                                  |
| ------------------------- | ------------------------------------------------------------- |
| **Table deny-list**       | Queries referencing FTI tables are rejected immediately       |
| **Column deny-list**      | Queries referencing FTI columns (AGI, SSN, etc.) are rejected |
| **Read-only enforcement** | Only SELECT statements are allowed (no DML)                   |
| **Comment stripping**     | SQL comments removed before validation to prevent bypass      |
| **Result filtering**      | FTI tables/columns hidden from list_tables and describe_table |
| **Row limits**            | Max 500 rows per query (prevents bulk data extraction)        |

## Tools

| Tool             | Description                                          |
| ---------------- | ---------------------------------------------------- |
| `query`          | Execute a read-only SQL query (FTI tables blocked)   |
| `list_tables`    | List tables in a schema (FTI tables excluded)        |
| `describe_table` | Show column definitions (FTI tables/columns blocked) |
| `search_tables`  | Search tables by name pattern (FTI tables excluded)  |
| `explain_plan`   | Show execution plan without running query            |
| `fti_status`     | Show current FTI protection rules                    |

## Setup

### Prerequisites

- Node.js 20+
- Oracle Instant Client installed
- Oracle service account credentials

### Install

```bash
cd ~/ai-mcp-servers/oracle-banner-mcp-server
npm install
```

### Environment Variables

All secrets must be stored in **macOS Keychain** — never hardcode credentials or connection strings.

```bash
security add-generic-password -a "$USER" -s "ORACLE_USER" -w "your_username" -U
security add-generic-password -a "$USER" -s "ORACLE_PASSWORD" -w "your_password" -U
security add-generic-password -a "$USER" -s "ORACLE_CONNECT_STRING" -w "your_connect_string" -U
```

Then export in `~/.zshrc`:

```bash
export ORACLE_USER=$(security find-generic-password -a "$USER" -s "ORACLE_USER" -w 2>/dev/null)
export ORACLE_PASSWORD=$(security find-generic-password -a "$USER" -s "ORACLE_PASSWORD" -w 2>/dev/null)
export ORACLE_CONNECT_STRING=$(security find-generic-password -a "$USER" -s "ORACLE_CONNECT_STRING" -w 2>/dev/null)
```

| Variable                | Required | Description                                                             |
| ----------------------- | -------- | ----------------------------------------------------------------------- |
| `ORACLE_USER`           | Yes      | Oracle username (store in macOS Keychain)                               |
| `ORACLE_PASSWORD`       | Yes      | Oracle password (store in macOS Keychain)                               |
| `ORACLE_CONNECT_STRING` | Yes      | Oracle connect string (store in macOS Keychain)                         |
| `ORACLE_LIB_DIR`        | No       | Path to Oracle Instant Client (e.g., `/opt/oracle/instantclient_23_26`) |

### MCP Configuration

Add to `~/.kiro/settings/mcp.json`:

```json
"oracle-banner": {
  "command": "/path/to/ai-mcp-servers/mcp-launch.sh",
  "args": ["/path/to/ai-mcp-servers/oracle-banner-mcp-server/index.js"],
  "env": {
    "ORACLE_USER": "${ORACLE_USER}",
    "ORACLE_PASSWORD": "${ORACLE_PASSWORD}",
    "ORACLE_CONNECT_STRING": "${ORACLE_CONNECT_STRING}",
    "ORACLE_LIB_DIR": "/opt/oracle/instantclient_23_26",
    "NODE_EXTRA_CA_CERTS": "/path/to/.kiro/zscaler-root-ca.pem"
  },
  "disabled": false,
  "autoApprove": ["list_tables", "describe_table", "search_tables", "fti_status"]
}
```

Note: `query` and `explain_plan` are intentionally NOT in `autoApprove` — the engineer confirms each query before execution.

## Related


- `.kiro/hooks/fti-query-guard.kiro.hook` — IDE-level soft block (defense in depth)
- `~/.kiro/steering/security-compliance.md` — AI steering rules
