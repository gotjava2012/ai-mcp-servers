// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import crypto from "crypto";
import https from "https";

// --- Config ---

const API_ID = process.env.VERACODE_API_ID;
const API_KEY = process.env.VERACODE_API_KEY;
const REST_HOST = "api.veracode.com";

if (!API_ID || !API_KEY) {
  console.error("VERACODE_API_ID and VERACODE_API_KEY are required");
  process.exit(1);
}

// --- HMAC-SHA-256 Auth (Veracode standard) ---

function hmac256(data, key, format) {
  return crypto.createHmac("sha256", key).update(data).digest(format);
}

function hexToBytes(hex) {
  const bytes = [];
  for (let i = 0; i < hex.length - 1; i += 2) {
    bytes.push(parseInt(hex.substr(i, 2), 16));
  }
  return Int8Array.from(bytes);
}

function generateAuthHeader(url, method) {
  const data = `id=${API_ID}&host=${REST_HOST}&url=${url}&method=${method}`;
  const timestamp = Date.now().toString();
  const nonce = crypto.randomBytes(16).toString("hex");
  const hashedNonce = hmac256(hexToBytes(nonce), hexToBytes(API_KEY));
  const hashedTimestamp = hmac256(timestamp, hashedNonce);
  const hashedVerStr = hmac256("vcode_request_version_1", hashedTimestamp);
  const signature = hmac256(data, hashedVerStr, "hex");
  return `VERACODE-HMAC-SHA-256 id=${API_ID},ts=${timestamp},nonce=${nonce},sig=${signature}`;
}

// --- HTTP client ---

function veracodeRequest(path, method = "GET") {
  return new Promise((resolve, reject) => {
    const options = {
      host: REST_HOST,
      path,
      method,
      headers: {
        Authorization: generateAuthHeader(path, method),
        "Content-Type": "application/json",
      },
    };
    const req = https.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        if (res.statusCode === 401) {
          reject(new Error(
            "Authentication failed (HTTP 401). Your Veracode API credentials are invalid or expired. " +
            "Please generate new credentials at: Veracode Platform → Account Settings → API Credentials. " +
            "Then update VERACODE_API_ID and VERACODE_API_KEY in your MCP server config (~/.kiro/settings/mcp.json) and restart."
          ));
        } else if (res.statusCode === 403) {
          reject(new Error(
            "Authorization failed (HTTP 403). Your API credentials don't have permission for this operation. " +
            "Ensure your Veracode account has read access to Applications, Scan Results, Findings, and Policy Compliance."
          ));
        } else if (res.statusCode === 429) {
          reject(new Error("Rate limited by Veracode API. Please wait a moment and try again."));
        } else if (res.statusCode >= 400) {
          reject(new Error(`Veracode API ${res.statusCode}: ${body}`));
        } else {
          resolve(body ? JSON.parse(body) : {});
        }
      });
    });
    req.on("error", (err) => {
      reject(new Error(`Network error connecting to Veracode API: ${err.message}. Check your internet connection and firewall settings.`));
    });
    req.end();
  });
}

// --- Helpers ---

function buildQs(params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

function text(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

// --- MCP Server ---

const server = new McpServer({ name: "veracode", version: "1.0.0" });

// 1. List/search applications
server.tool(
  "get_applications",
  "List all applications in your Veracode account. Optionally filter by name, policy compliance, or business unit.",
  {
    name: z.string().optional().describe("Filter by application name (partial match)"),
    policy_compliance: z.enum(["PASS", "DID_NOT_PASS", "CONDITIONAL_PASS", "NOT_ASSESSED", "DETERMINING"]).optional().describe("Filter by policy compliance status"),
    business_unit: z.string().optional().describe("Filter by business unit name"),
    page: z.number().optional().describe("Page number (0-based)"),
    size: z.number().optional().describe("Page size (default 50)"),
  },
  async (params) => {
    const qs = buildQs({
      name: params.name,
      policy_compliance: params.policy_compliance,
      business_unit: params.business_unit,
      page: params.page,
      size: params.size ?? 50,
    });
    const data = await veracodeRequest(`/appsec/v1/applications${qs}`);
    return text(data);
  }
);

// 2. Search applications by name
server.tool(
  "search_applications",
  "Search applications by name. Returns matching applications with their GUIDs and metadata.",
  {
    name: z.string().describe("Application name to search for"),
  },
  async (params) => {
    const qs = buildQs({ name: params.name, size: 100 });
    const data = await veracodeRequest(`/appsec/v1/applications${qs}`);
    return text(data);
  }
);

// 3. Get application details by GUID
server.tool(
  "get_application_details",
  "Get detailed information about a specific application by its GUID.",
  {
    app_guid: z.string().describe("Application GUID"),
  },
  async (params) => {
    const data = await veracodeRequest(`/appsec/v1/applications/${params.app_guid}`);
    return text(data);
  }
);

// 4. Get application details by name
server.tool(
  "get_application_details_by_name",
  "Get detailed information about an application by searching its name. Returns the first exact or closest match.",
  {
    name: z.string().describe("Application name"),
  },
  async (params) => {
    const qs = buildQs({ name: params.name, size: 10 });
    const list = await veracodeRequest(`/appsec/v1/applications${qs}`);
    const apps = list?._embedded?.applications || [];
    if (apps.length === 0) return text({ error: "No application found with that name" });
    const exact = apps.find((a) => a.profile?.name?.toLowerCase() === params.name.toLowerCase());
    const app = exact || apps[0];
    const detail = await veracodeRequest(`/appsec/v1/applications/${app.guid}`);
    return text(detail);
  }
);

// 5. Get scan results / summary
server.tool(
  "get_scan_status",
  "Get scan status and summary report for an application. Shows latest static, dynamic, SCA, and manual scan info.",
  {
    app_guid: z.string().describe("Application GUID"),
  },
  async (params) => {
    const data = await veracodeRequest(`/appsec/v1/applications/${params.app_guid}`);
    const scans = data?.scans || [];
    const profile = data?.profile || {};
    const policies = data?.policy_compliance_status;
    return text({ profile: profile.name, policy_compliance: policies, scans, last_completed_scan_date: data?.last_completed_scan_date });
  }
);

// 6. Get findings
server.tool(
  "get_findings",
  "Get detailed findings (vulnerabilities/flaws) for an application. Supports filtering by scan type, severity, CWE, and more.",
  {
    app_guid: z.string().describe("Application GUID"),
    scan_type: z.enum(["STATIC", "DYNAMIC", "SCA", "MANUAL"]).optional().describe("Filter by scan type"),
    severity_gte: z.number().min(0).max(5).optional().describe("Minimum severity (0-5, where 5 is most critical)"),
    cwe_id: z.number().optional().describe("Filter by CWE ID"),
    violates_policy: z.boolean().optional().describe("Only show findings that violate policy"),
    new: z.boolean().optional().describe("Only show new findings (not previously seen)"),
    page: z.number().optional().describe("Page number (0-based)"),
    size: z.number().optional().describe("Page size (default 50)"),
  },
  async (params) => {
    const qp = {
      scan_type: params.scan_type,
      "severity_gte[]": params.severity_gte,
      "cwe[]": params.cwe_id,
      violates_policy: params.violates_policy,
      new: params.new,
      page: params.page,
      size: params.size ?? 50,
    };
    const qs = buildQs(qp);
    const data = await veracodeRequest(`/appsec/v2/applications/${params.app_guid}/findings${qs}`);
    return text(data);
  }
);

// 7. Get findings by application name
server.tool(
  "get_findings_by_name",
  "Get findings for an application by searching its name. Combines app lookup + findings retrieval.",
  {
    name: z.string().describe("Application name"),
    scan_type: z.enum(["STATIC", "DYNAMIC", "SCA", "MANUAL"]).optional().describe("Filter by scan type"),
    severity_gte: z.number().min(0).max(5).optional().describe("Minimum severity (0-5)"),
    cwe_id: z.number().optional().describe("Filter by CWE ID"),
    violates_policy: z.boolean().optional().describe("Only show policy-violating findings"),
    size: z.number().optional().describe("Page size (default 50)"),
  },
  async (params) => {
    const listQs = buildQs({ name: params.name, size: 10 });
    const list = await veracodeRequest(`/appsec/v1/applications${listQs}`);
    const apps = list?._embedded?.applications || [];
    if (apps.length === 0) return text({ error: "No application found with that name" });
    const exact = apps.find((a) => a.profile?.name?.toLowerCase() === params.name.toLowerCase());
    const app = exact || apps[0];
    const qp = {
      scan_type: params.scan_type,
      "severity_gte[]": params.severity_gte,
      "cwe[]": params.cwe_id,
      violates_policy: params.violates_policy,
      size: params.size ?? 50,
    };
    const qs = buildQs(qp);
    const data = await veracodeRequest(`/appsec/v2/applications/${app.guid}/findings${qs}`);
    return text({ application: app.profile?.name, guid: app.guid, findings: data });
  }
);

// 8. Get policy compliance
server.tool(
  "get_policy_compliance",
  "Check policy compliance status for an application or list applications by compliance status.",
  {
    app_guid: z.string().optional().describe("Application GUID (if checking a specific app)"),
    policy_compliance: z.enum(["PASS", "DID_NOT_PASS", "CONDITIONAL_PASS", "NOT_ASSESSED", "DETERMINING"]).optional().describe("Filter all apps by compliance status"),
    size: z.number().optional().describe("Page size (default 50)"),
  },
  async (params) => {
    if (params.app_guid) {
      const data = await veracodeRequest(`/appsec/v1/applications/${params.app_guid}`);
      return text({
        application: data?.profile?.name,
        guid: params.app_guid,
        policy_compliance_status: data?.policy_compliance_status,
        policies: data?.policies,
      });
    }
    const qs = buildQs({ policy_compliance: params.policy_compliance, size: params.size ?? 50 });
    const data = await veracodeRequest(`/appsec/v1/applications${qs}`);
    return text(data);
  }
);

// --- Start ---

const transport = new StdioServerTransport();
await server.connect(transport);