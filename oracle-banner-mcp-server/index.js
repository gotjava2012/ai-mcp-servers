// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import oracledb from "oracledb";

// ═══════════════════════════════════════════════════════════════════════════════
// Configuration
// ═══════════════════════════════════════════════════════════════════════════════

const { ORACLE_USER, ORACLE_PASSWORD, ORACLE_CONNECT_STRING, ORACLE_LIB_DIR } =
  process.env;

// Multi-environment support
const ENVIRONMENTS = {
  dev: process.env.ORACLE_CONNECT_DEV || "oracle.dev.example.com:1521/lane1.example.com",
  stage: process.env.ORACLE_CONNECT_STAGE || "oracle.stage.example.com:1521/lane1.example.com",
  prod: process.env.ORACLE_CONNECT_PROD || "oracle.example.com:1521/lane1.example.com",
};

const DEFAULT_ENV = "dev";

function getConnectString(env) {
  const e = (env || DEFAULT_ENV).toLowerCase();
  return ENVIRONMENTS[e] || ORACLE_CONNECT_STRING || ENVIRONMENTS[DEFAULT_ENV];
}

if (!ORACLE_USER || !ORACLE_PASSWORD) {
  console.error(
    "Missing env vars: ORACLE_USER, ORACLE_PASSWORD",
  );
  process.exit(1);
}

if (ORACLE_LIB_DIR) {
  try {
    oracledb.initOracleClient({ libDir: ORACLE_LIB_DIR });
  } catch (e) {
    // Already initialized — ignore
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// FTI PROTECTION — IRS Publication 1075 Compliance
// ═══════════════════════════════════════════════════════════════════════════════

const FTI_BLOCKED_TABLES = new Set([
  "RFRBASE",
  "RFRASPC",
  "RCRAPP1",
  "RCRAPP2",
  "RCRAPP3",
  "RCRAPP4",
  "RCRSARI",
  "RPRADSB",
  "RPRAWRD",
  "SPBPERS",
  "TBRACCD",
]);

const FTI_BLOCKED_COLUMNS = new Set([
  "AGI",
  "ADJUSTED_GROSS_INCOME",
  "TAX_PAID",
  "TAX_RETURN",
  "FAFSA_INCOME",
  "UNTAX_INCOME",
  "IRS_FLAG",
  "IRS_MATCH",
  "SSN",
  "SOCIAL_SECURITY",
  "BANK_ROUTING",
  "BANK_ACCT",
]);

/**
 * Strips SQL comments, normalizes Unicode to ASCII, and collapses whitespace
 * to prevent bypass via comment injection, encoding tricks, or Unicode
 * homoglyphs (CWE-95, CWE-176).
 */
function normalizeSql(sql) {
  return sql
    .normalize("NFKC") // Normalize Unicode (homoglyph defense)
    .replace(/\/\*[\s\S]*?\*\//g, " ") // Remove block comments
    .replace(/--[^\n]*/g, " ") // Remove line comments
    .replace(/\s+/g, " ") // Collapse whitespace
    .trim();
}

/**
 * Additional injection checks beyond SELECT-only enforcement.
 * Rejects patterns that could be used to smuggle statements or
 * exploit EXPLAIN PLAN concatenation.
 */
function containsInjectionPatterns(sql) {
  const upper = sql.toUpperCase();
  // Semicolons allow statement chaining
  if (sql.includes(";")) return "Semicolons are not permitted.";
  // UNION-based injection
  if (/\bUNION\s+(ALL\s+)?SELECT\b/.test(upper))
    return "UNION SELECT is not permitted.";
  // Subquery attempting to call procedures/functions that modify state
  if (/\b(EXECUTE|EXEC|CALL|DBMS_|UTL_)\b/.test(upper))
    return "Procedure/function calls are not permitted.";
  // INTO clause (SELECT INTO can write to variables/files)
  if (/\bINTO\s+(OUTFILE|DUMPFILE|@)\b/.test(upper))
    return "INTO clause is not permitted.";
  // Oracle-specific: ALTER SESSION, SET ROLE
  if (/\b(ALTER\s+SESSION|SET\s+ROLE)\b/.test(upper))
    return "Session modification is not permitted.";
  return null;
}

/**
 * Validates a SQL query against FTI protection rules.
 * Returns { allowed: boolean, reason: string }
 */
function validateQuery(sql) {
  const normalized = normalizeSql(sql);
  const upperSql = normalized.toUpperCase();

  // Must start with SELECT after normalization
  if (!/^\s*SELECT\b/i.test(normalized)) {
    return {
      allowed: false,
      reason:
        "BLOCKED: Only SELECT queries are permitted. This server is read-only.",
    };
  }

  // Check for DML keywords anywhere (catches subquery tricks)
  if (
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|MERGE|GRANT|REVOKE)\b/.test(
      upperSql,
    )
  ) {
    return {
      allowed: false,
      reason:
        "BLOCKED: Query contains prohibited keywords. This server is read-only.",
    };
  }

  // Check for injection patterns
  const injectionReason = containsInjectionPatterns(normalized);
  if (injectionReason) {
    return { allowed: false, reason: `BLOCKED: ${injectionReason}` };
  }

  // Check for blocked tables
  for (const table of FTI_BLOCKED_TABLES) {
    if (new RegExp(`\\b(\\w+\\.)?${table}\\b`).test(upperSql)) {
      return {
        allowed: false,
        reason: `BLOCKED: Query references FTI-protected table "${table}". Access prohibited under IRS Publication 1075.`,
      };
    }
  }

  // Check for blocked columns
  for (const col of FTI_BLOCKED_COLUMNS) {
    if (new RegExp(`\\b${col}\\b`).test(upperSql)) {
      return {
        allowed: false,
        reason: `BLOCKED: Query references FTI-protected column "${col}". This column contains Federal Tax Information.`,
      };
    }
  }

  return { allowed: true };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Database Connection
// ═══════════════════════════════════════════════════════════════════════════════

let pools = {};

async function getPool(env) {
  const key = (env || DEFAULT_ENV).toLowerCase();
  if (!pools[key]) {
    try {
      pools[key] = await oracledb.createPool({
        user: ORACLE_USER,
        password: ORACLE_PASSWORD,
        connectString: getConnectString(key),
        poolMin: 1,
        poolMax: 4,
        poolIncrement: 1,
      });
    } catch (err) {
      pools[key] = null;
      throw new Error(`Failed to create connection pool for ${key}: ${err.message}`);
    }
  }
  return pools[key];
}

async function executeQuery(sql, params = {}, maxRows = 100, env) {
  let conn;
  try {
    const p = await getPool(env);
    conn = await p.getConnection();
    return await conn.execute(sql, params, {
      maxRows,
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
  } finally {
    if (conn) {
      try {
        await conn.close();
      } catch (e) {
        /* ignore */
      }
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// MCP Server
// ═══════════════════════════════════════════════════════════════════════════════

function reply(data) {
  return {
    content: [
      {
        type: "text",
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

const server = new McpServer({
  name: "oracle-banner",
  version: "1.3.0",
  description:
    "Oracle Banner database server with FTI data protection (IRS Pub 1075)",
});

server.tool(
  "query",
  "Execute a read-only SQL query against Oracle Banner. FTI-protected tables are blocked.",
  {
    sql: z
      .string()
      .describe(
        "SELECT query to execute. Only SELECT statements are allowed. FTI tables (RFRBASE, RFRASPC, RCRAPP1-4, SPBPERS, etc.) are blocked.",
      ),
    params: z
      .record(z.any())
      .optional()
      .describe(
        "Named bind parameters as key-value pairs (e.g., {pidm: 12345})",
      ),
    max_rows: z
      .number()
      .optional()
      .describe("Maximum rows to return (default 100, max 500)"),
    env: z
      .enum(["dev", "stage", "prod"])
      .optional()
      .describe("Oracle environment (default: dev)"),
  },
  async ({ sql, params, max_rows, env }) => {
    const v = validateQuery(sql);
    if (!v.allowed) return reply(`🚫 ${v.reason}`);

    const limit = Math.min(max_rows || 100, 500);
    try {
      const result = await executeQuery(sql, params || {}, limit, env);
      const rows = result.rows || [];
      if (rows.length === 0) return reply("No rows returned.");
      return reply({
        columns: result.metaData?.map((m) => m.name) || [],
        rows,
        rowCount: rows.length,
        truncated: rows.length >= limit,
      });
    } catch (err) {
      return reply(`Query error: ${err.message}`);
    }
  },
);

server.tool(
  "list_tables",
  "List tables accessible in a given schema. FTI-protected tables are excluded from results.",
  {
    schema: z
      .string()
      .optional()
      .describe(
        "Schema name (default: current user's schema). e.g., SATURN, APP_FINAID, FAISMGR",
      ),
  },
  async ({ schema }) => {
    const owner = (schema || ORACLE_USER).toUpperCase();
    try {
      const result = await executeQuery(
        `SELECT table_name, num_rows FROM all_tables WHERE owner = :owner ORDER BY table_name`,
        { owner },
        1000,
      );
      const rows = (result.rows || []).filter(
        (r) => !FTI_BLOCKED_TABLES.has(r.TABLE_NAME),
      );
      return reply({
        schema: owner,
        tables: rows.map((r) => ({
          name: r.TABLE_NAME,
          approxRows: r.NUM_ROWS,
        })),
        count: rows.length,
      });
    } catch (err) {
      return reply(`Error listing tables: ${err.message}`);
    }
  },
);

server.tool(
  "describe_table",
  "Show column definitions for a table. Blocked for FTI-protected tables.",
  {
    table: z.string().describe("Table name (e.g., SGBSTDN, RORSTAT)"),
    schema: z
      .string()
      .optional()
      .describe("Schema name (default: searches all accessible schemas)"),
  },
  async ({ table, schema }) => {
    const upperTable = table.toUpperCase();
    if (FTI_BLOCKED_TABLES.has(upperTable)) {
      return reply(
        `🚫 BLOCKED: "${upperTable}" is an FTI-protected table. Access is prohibited under IRS Publication 1075.`,
      );
    }

    const sql = schema
      ? `SELECT column_name, data_type, data_length, nullable FROM all_tab_columns WHERE owner = :owner AND table_name = :table_name ORDER BY column_id`
      : `SELECT owner, column_name, data_type, data_length, nullable FROM all_tab_columns WHERE table_name = :table_name ORDER BY owner, column_id`;
    const params = schema
      ? { owner: schema.toUpperCase(), table_name: upperTable }
      : { table_name: upperTable };

    try {
      const result = await executeQuery(sql, params, 500);
      const rows = result.rows || [];
      const safeRows = rows.filter(
        (r) => !FTI_BLOCKED_COLUMNS.has(r.COLUMN_NAME?.toUpperCase()),
      );
      return reply({
        table: upperTable,
        schema: schema?.toUpperCase() || rows[0]?.OWNER || "unknown",
        columns: safeRows.map((r) => ({
          name: r.COLUMN_NAME,
          type: r.DATA_TYPE,
          length: r.DATA_LENGTH,
          nullable: r.NULLABLE === "Y",
        })),
        count: safeRows.length,
        note:
          safeRows.length < rows.length
            ? "Some columns hidden (FTI-protected)."
            : undefined,
      });
    } catch (err) {
      return reply(`Error describing table: ${err.message}`);
    }
  },
);

server.tool(
  "search_tables",
  "Search for tables matching a pattern across accessible schemas.",
  {
    pattern: z
      .string()
      .describe(
        "Table name pattern (supports % wildcard, e.g., 'SGB%' or '%STUDENT%')",
      ),
    schema: z.string().optional().describe("Limit search to a specific schema"),
  },
  async ({ pattern, schema }) => {
    const sql = schema
      ? `SELECT owner, table_name, num_rows FROM all_tables WHERE owner = :owner AND table_name LIKE :pattern ORDER BY table_name`
      : `SELECT owner, table_name, num_rows FROM all_tables WHERE table_name LIKE :pattern AND owner IN ('SATURN','APP_FINAID','APP_DSS','FAISMGR','GENERAL','TAISMGR') ORDER BY owner, table_name`;
    const params = schema
      ? { owner: schema.toUpperCase(), pattern: pattern.toUpperCase() }
      : { pattern: pattern.toUpperCase() };

    try {
      const result = await executeQuery(sql, params, 200);
      const rows = (result.rows || []).filter(
        (r) => !FTI_BLOCKED_TABLES.has(r.TABLE_NAME),
      );
      return reply({
        pattern,
        results: rows.map((r) => ({
          schema: r.OWNER,
          table: r.TABLE_NAME,
          approxRows: r.NUM_ROWS,
        })),
        count: rows.length,
      });
    } catch (err) {
      return reply(`Error searching tables: ${err.message}`);
    }
  },
);

server.tool(
  "explain_plan",
  "Show the execution plan for a query without running it. Useful for performance analysis.",
  { sql: z.string().describe("The SELECT query to explain") },
  async ({ sql }) => {
    const v = validateQuery(sql);
    if (!v.allowed) return reply(`🚫 ${v.reason}`);

    const stmtId = `MCP_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let conn;
    try {
      const p = await getPool();
      conn = await p.getConnection();
      await conn.execute(
        `EXPLAIN PLAN SET STATEMENT_ID = '${stmtId}' FOR ${sql}`,
      );
      const plan = await conn.execute(
        `SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY('PLAN_TABLE', :stmt_id, 'BASIC'))`,
        { stmt_id: stmtId },
        { maxRows: 100, outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      await conn.execute(
        `DELETE FROM PLAN_TABLE WHERE STATEMENT_ID = :stmt_id`,
        { stmt_id: stmtId },
      );
      await conn.commit();
      const output = (plan.rows || [])
        .map((r) => r.PLAN_TABLE_OUTPUT)
        .join("\n");
      return reply(output || "No plan output.");
    } catch (err) {
      return reply(`Error generating plan: ${err.message}`);
    } finally {
      if (conn) {
        try {
          await conn.close();
        } catch (e) {
          /* ignore */
        }
      }
    }
  },
);

server.tool(
  "fti_status",
  "Show which tables and columns are blocked by FTI protection rules.",
  {},
  async () => {
    return reply({
      policy: "IRS Publication 1075 — Federal Tax Information Protection",
      enforcement:
        "Hard block — queries referencing these tables/columns are rejected before reaching the database.",
      blocked_tables: [...FTI_BLOCKED_TABLES].sort(),
      blocked_columns: [...FTI_BLOCKED_COLUMNS].sort(),
    });
  },
);

// ═══════════════════════════════════════════════════════════════════════════════
// Startup
// ═══════════════════════════════════════════════════════════════════════════════

async function shutdown() {
  for (const p of Object.values(pools)) {
    if (p) {
      try { await p.close(10); } catch (e) { /* best effort */ }
    }
  }
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await server.connect(new StdioServerTransport());