#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, keychainGet } from "@ai-mcp/sdk";
/**
 * Oracle Banner MCP Server
 * Provides Banner-specific assessment/student tools + safe general query capabilities.
 * Leverages Oracle SQLcl MCP patterns (run-sql, list-tables, connect) with Banner domain knowledge.
 */
class OracleBannerServer extends SlyMcpServer {
    oracledb = null;
    initialized = false;
    constructor() {
        super({ name: "oracle-banner", version: "4.0.0", requiredEnv: ["ORACLE_USER"] });
        this.registerTools();
    }
    // --- Connection Management ---
    async getOracleDb() {
        if (!this.oracledb) {
            this.oracledb = (await import("oracledb")).default;
            if (!this.initialized) {
                try {
                    this.oracledb.initOracleClient({ libDir: process.env.ORACLE_CLIENT_LIB || keychainGet("ORACLE_CLIENT_LIB") || "/Users/michael.nahal/lib/instantclient" });
                }
                catch (_) { /* already initialized */ }
                this.initialized = true;
            }
        }
        return this.oracledb;
    }
    getCredentials(env) {
        const envUpper = env.toUpperCase();
        return {
            user: keychainGet(`ORACLE_${envUpper}_USER`) || keychainGet("ORACLE_USER") || process.env.ORACLE_USER || "",
            password: keychainGet(`ORACLE_${envUpper}_PASSWORD`) || keychainGet("ORACLE_PASSWORD") || process.env.ORACLE_PASSWORD || "",
            connectString: keychainGet(`ORACLE_CONNECT_${envUpper}`) || process.env[`ORACLE_CONNECT_${envUpper}`] || process.env.ORACLE_CONNECT_STRING || "",
        };
    }
    async execute(sql, params, env = "dev", maxRows = 100) {
        const oracledb = await this.getOracleDb();
        const creds = this.getCredentials(env);
        if (!creds.connectString)
            throw new Error(`No connection string for env '${env}'. Set ORACLE_CONNECT_${env.toUpperCase()} in keychain or env.`);
        const conn = await oracledb.getConnection({
            user: creds.user,
            password: creds.password,
            connectString: creds.connectString,
        });
        try {
            const result = await conn.execute(sql, params, { outFormat: oracledb.OUT_FORMAT_OBJECT, maxRows });
            return result.rows;
        }
        finally {
            await conn.close();
        }
    }
    // --- Tool Registration ---
    registerTools() {
        // ═══════════════════════════════════════════
        // General Database Tools (SQLcl-style)
        // ═══════════════════════════════════════════
        this.tool({
            name: "run_sql",
            description: "Execute a read-only SQL query against Oracle Banner. Use bind variables (:1, :2) for parameters.",
            schema: {
                sql: z.string().describe("SELECT query (use :1, :2 for bind params)"),
                params: z.array(z.union([z.string(), z.number()])).optional().describe("Bind parameter values"),
                env: z.enum(["dev", "stage", "prod"]).optional().describe("Environment (default: dev)"),
                max_rows: z.number().optional().describe("Max rows to return (default: 100)"),
            },
            handler: async ({ sql, params, env, max_rows }) => {
                if (!/^\s*(select|with)/i.test(sql))
                    throw new Error("Only SELECT/WITH queries allowed via run_sql. Use run_dml for modifications.");
                return await this.execute(sql, params || [], env || "dev", max_rows || 100);
            },
        });
        this.tool({
            name: "run_dml",
            description: "Execute a DML statement (INSERT, UPDATE, DELETE) with bind variables. Returns rows affected. COMMIT is NOT automatic.",
            schema: {
                sql: z.string().describe("DML statement (use :1, :2 for bind params)"),
                params: z.array(z.union([z.string(), z.number()])).optional().describe("Bind parameter values"),
                env: z.enum(["dev", "stage", "prod"]).optional().describe("Environment (default: dev)"),
                auto_commit: z.boolean().optional().describe("Auto-commit after execution (default: false)"),
            },
            handler: async ({ sql, params, env, auto_commit }) => {
                if (/^\s*select/i.test(sql))
                    throw new Error("Use run_sql for SELECT queries");
                if (/^\s*(drop|truncate|alter|create|grant)/i.test(sql))
                    throw new Error("DDL not allowed. Only INSERT/UPDATE/DELETE permitted.");
                const oracledb = await this.getOracleDb();
                const creds = this.getCredentials(env || "dev");
                const conn = await oracledb.getConnection({ user: creds.user, password: creds.password, connectString: creds.connectString });
                try {
                    const result = await conn.execute(sql, params || [], { autoCommit: auto_commit || false });
                    return { rowsAffected: result.rowsAffected, committed: auto_commit || false };
                }
                finally {
                    await conn.close();
                }
            },
        });
        this.tool({
            name: "list_tables",
            description: "List tables in an Oracle schema. Filter by name pattern.",
            schema: {
                owner: z.string().optional().describe("Schema owner (default: SCHEMA_RESULTS)"),
                filter: z.string().optional().describe("Table name filter (partial match)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ owner, filter, env }) => {
                const params = [owner || "SCHEMA_RESULTS"];
                let sql = "SELECT table_name, num_rows FROM all_tables WHERE owner = :1";
                if (filter) {
                    sql += " AND table_name LIKE :2";
                    params.push(`%${filter.toUpperCase()}%`);
                }
                sql += " ORDER BY table_name";
                return await this.execute(sql, params, env || "dev", 500);
            },
        });
        this.tool({
            name: "describe_table",
            description: "Get column definitions for an Oracle table",
            schema: {
                table: z.string().describe("Table name"),
                owner: z.string().optional().describe("Schema owner (default: SCHEMA_RESULTS)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ table, owner, env }) => {
                return await this.execute("SELECT column_name, data_type, data_length, data_precision, nullable FROM all_tab_columns WHERE owner = :1 AND table_name = :2 ORDER BY column_id", [owner || "SCHEMA_RESULTS", table.toUpperCase()], env || "dev");
            },
        });
        this.tool({
            name: "list_schemas",
            description: "List available schemas in the database",
            schema: { env: z.enum(["dev", "stage", "prod"]).optional() },
            handler: async ({ env }) => {
                return await this.execute("SELECT username FROM all_users WHERE username LIKE 'APP%' ORDER BY username", [], env || "dev");
            },
        });
        this.tool({
            name: "get_indexes",
            description: "List indexes on a table",
            schema: {
                table: z.string(), owner: z.string().optional(),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ table, owner, env }) => {
                return await this.execute(`SELECT i.index_name, i.uniqueness, LISTAGG(c.column_name, ', ') WITHIN GROUP (ORDER BY c.column_position) as columns
           FROM all_indexes i JOIN all_ind_columns c ON i.index_name = c.index_name AND i.owner = c.index_owner
           WHERE i.table_owner = :1 AND i.table_name = :2
           GROUP BY i.index_name, i.uniqueness ORDER BY i.index_name`, [owner || "SCHEMA_RESULTS", table.toUpperCase()], env || "dev");
            },
        });
        this.tool({
            name: "get_constraints",
            description: "List constraints and foreign keys on a table",
            schema: {
                table: z.string(), owner: z.string().optional(),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ table, owner, env }) => {
                return await this.execute(`SELECT c.constraint_name, c.constraint_type, c.status,
                  LISTAGG(cc.column_name, ', ') WITHIN GROUP (ORDER BY cc.position) as columns,
                  c.r_constraint_name as references_constraint
           FROM all_constraints c
           JOIN all_cons_columns cc ON c.constraint_name = cc.constraint_name AND c.owner = cc.owner
           WHERE c.owner = :1 AND c.table_name = :2
           GROUP BY c.constraint_name, c.constraint_type, c.status, c.r_constraint_name
           ORDER BY c.constraint_type, c.constraint_name`, [owner || "SCHEMA_RESULTS", table.toUpperCase()], env || "dev");
            },
        });
        this.tool({
            name: "get_view_definition",
            description: "Get the SQL source of a view",
            schema: {
                view: z.string(), owner: z.string().optional(),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ view, owner, env }) => {
                const rows = await this.execute("SELECT text FROM all_views WHERE owner = :1 AND view_name = :2", [owner || "SCHEMA_DSS", view.toUpperCase()], env || "dev");
                return rows?.[0]?.TEXT || "View not found";
            },
        });
        this.tool({
            name: "explain_plan",
            description: "Get the execution plan for a SELECT query",
            schema: {
                sql: z.string().describe("SELECT query to explain"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ sql, env }) => {
                if (!/^\s*(select|with)/i.test(sql))
                    throw new Error("Only SELECT/WITH queries can be explained");
                const oracledb = await this.getOracleDb();
                const creds = this.getCredentials(env || "dev");
                const conn = await oracledb.getConnection({ user: creds.user, password: creds.password, connectString: creds.connectString });
                try {
                    await conn.execute(`EXPLAIN PLAN FOR ${sql}`, []);
                    const result = await conn.execute("SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY())", [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
                    return result.rows?.map((r) => r.PLAN_TABLE_OUTPUT).join("\n");
                }
                finally {
                    await conn.close();
                }
            },
        });
        // ═══════════════════════════════════════════
        // Banner Student & Assessment Domain Tools
        // ═══════════════════════════════════════════
        this.tool({
            name: "lookup_student",
            description: "Look up a student by PIDM, student ID, or email. Returns student info from Banner.",
            schema: {
                pidm: z.number().optional().describe("Student PIDM"),
                student_id: z.string().optional().describe("Student ID"),
                email: z.string().optional().describe("Student email"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ pidm, student_id, email, env }) => {
                let sql;
                let params;
                if (pidm) {
                    sql = "SELECT student_info_pidm, student_info_id, student_info_email, student_info_first_name, student_info_last_name FROM schema_rec.student_info WHERE student_info_pidm = :1";
                    params = [pidm];
                }
                else if (student_id) {
                    sql = "SELECT student_info_pidm, student_info_id, student_info_email, student_info_first_name, student_info_last_name FROM schema_rec.student_info WHERE student_info_student_id = :1";
                    params = [student_id];
                }
                else if (email) {
                    sql = "SELECT student_info_pidm, student_info_id, student_info_email, student_info_first_name, student_info_last_name FROM schema_rec.student_info WHERE student_info_email = :1";
                    params = [email];
                }
                else {
                    throw new Error("Provide at least one of: pidm, student_id, or email");
                }
                return await this.execute(sql, params, env || "dev");
            },
        });
        this.tool({
            name: "get_assessment_results",
            description: "Get assessment results for a student. Returns scores, status, and dates from TBL_ASSESSMENTS.",
            schema: {
                pidm: z.number().describe("Student PIDM"),
                assessment_title: z.string().optional().describe("Filter by assessment title (partial match)"),
                status: z.number().optional().describe("Status check (1=active, 0=inactive)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ pidm, assessment_title, status, env }) => {
                let sql = `SELECT a.assess_title, a.assess_score, a.assess_status_chk, a.assess_pass_chk, 
                          a.received_time, a.assess_date, a.assess_tblkey
                   FROM schema_results.tbl_assessments a
                   JOIN schema_rec.student_info w ON w.student_info_id = a.assess_student_infoid_fk
                   WHERE w.student_info_pidm = :1`;
                const params = [pidm];
                if (assessment_title) {
                    sql += " AND a.assess_title LIKE :2";
                    params.push(`%${assessment_title}%`);
                }
                if (status !== undefined) {
                    sql += ` AND a.assess_status_chk = :${params.length + 1}`;
                    params.push(status);
                }
                sql += " ORDER BY a.received_time DESC";
                return await this.execute(sql, params, env || "dev");
            },
        });
        this.tool({
            name: "find_duplicate_scores",
            description: "Find students with duplicate assessment scores (same PIDM + title with multiple active records)",
            schema: {
                pidms: z.array(z.number()).optional().describe("Specific PIDMs to check (omit to scan all)"),
                since: z.string().optional().describe("Only check records received since date (YYYY-MM-DD)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ pidms, since, env }) => {
                let sql = `SELECT w.student_info_pidm, a.assess_title, COUNT(*) as cnt, 
                          MIN(a.received_time) as earliest, MAX(a.received_time) as latest
                   FROM schema_results.tbl_assessments a
                   JOIN schema_rec.student_info w ON w.student_info_id = a.assess_student_infoid_fk
                   WHERE a.assess_status_chk = 1`;
                const params = [];
                if (pidms && pidms.length > 0) {
                    sql += ` AND w.student_info_pidm IN (${pidms.map((_, i) => `:${i + 1}`).join(",")})`;
                    params.push(...pidms);
                }
                if (since) {
                    sql += ` AND a.received_time >= TO_DATE(:${params.length + 1}, 'YYYY-MM-DD')`;
                    params.push(since);
                }
                sql += " GROUP BY w.student_info_pidm, a.assess_title HAVING COUNT(*) > 1 ORDER BY cnt DESC";
                return await this.execute(sql, params, env || "dev");
            },
        });
        this.tool({
            name: "get_assessment_items",
            description: "Get item-level detail (responses, scores) for an assessment attempt",
            schema: {
                assess_tblkey: z.number().describe("Assessment table key (assess_tblkey from get_assessment_results)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ assess_tblkey, env }) => {
                return await this.execute(`SELECT items_code, items_number, items_response, items_points, items_time
           FROM schema_results.tbl_items WHERE items_assess_fk = :1 ORDER BY items_number`, [assess_tblkey], env || "dev");
            },
        });
        this.tool({
            name: "search_assessments",
            description: "Search assessments by title, date range, or score range across all students",
            schema: {
                title: z.string().optional().describe("Assessment title (partial match)"),
                date_from: z.string().optional().describe("Start date (YYYY-MM-DD)"),
                date_to: z.string().optional().describe("End date (YYYY-MM-DD)"),
                min_score: z.number().optional(),
                max_score: z.number().optional(),
                limit: z.number().optional().describe("Max rows (default 50)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ title, date_from, date_to, min_score, max_score, limit, env }) => {
                let sql = `SELECT w.student_info_pidm, a.assess_title, a.assess_score, a.assess_pass_chk, a.received_time
                   FROM schema_results.tbl_assessments a
                   JOIN schema_rec.student_info w ON w.student_info_id = a.assess_student_infoid_fk
                   WHERE a.assess_status_chk = 1`;
                const params = [];
                if (title) {
                    sql += ` AND a.assess_title LIKE :${params.length + 1}`;
                    params.push(`%${title}%`);
                }
                if (date_from) {
                    sql += ` AND a.received_time >= TO_DATE(:${params.length + 1}, 'YYYY-MM-DD')`;
                    params.push(date_from);
                }
                if (date_to) {
                    sql += ` AND a.received_time <= TO_DATE(:${params.length + 1}, 'YYYY-MM-DD')`;
                    params.push(date_to);
                }
                if (min_score !== undefined) {
                    sql += ` AND a.assess_score >= :${params.length + 1}`;
                    params.push(min_score);
                }
                if (max_score !== undefined) {
                    sql += ` AND a.assess_score <= :${params.length + 1}`;
                    params.push(max_score);
                }
                sql += " ORDER BY a.received_time DESC";
                return await this.execute(sql, params, env || "dev", limit || 50);
            },
        });
        this.tool({
            name: "count_assessments",
            description: "Count assessments by title, grouped by month. Useful for tracking assessment creation volume.",
            schema: {
                title: z.string().optional().describe("Assessment title filter (partial match)"),
                date_from: z.string().optional().describe("Start date (YYYY-MM-DD)"),
                date_to: z.string().optional().describe("End date (YYYY-MM-DD)"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ title, date_from, date_to, env }) => {
                let sql = `SELECT TO_CHAR(a.received_time, 'YYYY-MM') as month, COUNT(*) as count,
                          COUNT(CASE WHEN a.assess_pass_chk = 1 THEN 1 END) as passed,
                          COUNT(CASE WHEN a.assess_pass_chk = 0 THEN 1 END) as failed
                   FROM schema_results.tbl_assessments a
                   WHERE a.assess_status_chk = 1`;
                const params = [];
                if (title) {
                    sql += ` AND a.assess_title LIKE :${params.length + 1}`;
                    params.push(`%${title}%`);
                }
                if (date_from) {
                    sql += ` AND a.received_time >= TO_DATE(:${params.length + 1}, 'YYYY-MM-DD')`;
                    params.push(date_from);
                }
                if (date_to) {
                    sql += ` AND a.received_time <= TO_DATE(:${params.length + 1}, 'YYYY-MM-DD')`;
                    params.push(date_to);
                }
                sql += " GROUP BY TO_CHAR(a.received_time, 'YYYY-MM') ORDER BY month";
                return await this.execute(sql, params, env || "dev", 500);
            },
        });
        this.tool({
            name: "get_student_history",
            description: "Get a student's full assessment history with pass/fail status",
            schema: {
                pidm: z.number().describe("Student PIDM"),
                env: z.enum(["dev", "stage", "prod"]).optional(),
            },
            handler: async ({ pidm, env }) => {
                return await this.execute(`SELECT a.assess_title, a.assess_score, a.assess_pass_chk,
                  a.assess_date, a.received_time, a.assess_status_chk
           FROM schema_results.tbl_assessments a
           JOIN schema_rec.student_info w ON w.student_info_id = a.assess_student_infoid_fk
           WHERE w.student_info_pidm = :1
           ORDER BY a.received_time DESC`, [pidm], env || "dev", 500);
            },
        });
        this.tool({
            name: "check_connection",
            description: "Test Oracle connection to a specific environment",
            schema: { env: z.enum(["dev", "stage", "prod"]).optional() },
            handler: async ({ env }) => {
                const creds = this.getCredentials(env || "dev");
                const rows = await this.execute("SELECT SYS_CONTEXT('USERENV','DB_NAME') as db_name, SYS_CONTEXT('USERENV','SESSION_USER') as session_user, SYSDATE as current_time FROM dual", [], env || "dev");
                return { ...rows[0], environment: env || "dev", connectString: creds.connectString.replace(/:[^:@]*@/, ':***@') };
            },
        });
    }
}
new OracleBannerServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });
