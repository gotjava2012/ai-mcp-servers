#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, http, keychainGet } from "@ai-mcp/sdk";
import { createHmac } from "crypto";
const VERACODE_BASE = "https://analysiscenter.veracode.com/api/5.0";
const VERACODE_API_BASE = "https://api.veracode.com/appsec/v1";
class VeracodeServer extends SlyMcpServer {
    apiId;
    apiKey;
    constructor() {
        super({ name: "veracode", version: "3.0.0", requiredEnv: ["VERACODE_API_ID", "VERACODE_API_KEY"] });
        this.apiId = keychainGet("veracode-api-id") || process.env.VERACODE_API_ID || "";
        this.apiKey = keychainGet("veracode-api-key") || process.env.VERACODE_API_KEY || "";
        this.registerTools();
    }
    authHeader(url, method) {
        const timestamp = Date.now().toString();
        const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
        const parsedUrl = new URL(url);
        const host = parsedUrl.hostname.toLowerCase();
        const urlPath = parsedUrl.pathname + (parsedUrl.search || "");
        const signingData = `id=${this.apiId.toLowerCase()}&host=${host}&url=${urlPath}&method=${method.toUpperCase()}`;
        // Veracode HMAC key derivation: key(hex) -> nonceKey -> timestampKey -> signingKey
        const keyBytes = Buffer.from(this.apiKey, "hex");
        const nonceBytes = Buffer.from(nonce, "hex");
        const nonceKey = createHmac("sha256", keyBytes).update(nonceBytes).digest();
        const timestampKey = createHmac("sha256", nonceKey).update(timestamp, "utf8").digest();
        const signingKey = createHmac("sha256", timestampKey).update("vcode_request_version_1", "utf8").digest();
        const signature = createHmac("sha256", signingKey).update(signingData, "utf8").digest("hex");
        return { Authorization: `VERACODE-HMAC-SHA-256 id=${this.apiId.toLowerCase()},ts=${timestamp},nonce=${nonce},sig=${signature}` };
    }
    async veracodeGet(path, version = "v1") {
        const base = version === "v2" ? "https://api.veracode.com/appsec/v2" : VERACODE_API_BASE;
        const url = `${base}${path}`;
        const r = await http.get(url, { ...this.authHeader(url, "GET"), Accept: "application/json" });
        if (!r.ok)
            throw new Error(`Veracode ${r.status}: ${r.body.slice(0, 200)}`);
        return r.json();
    }
    registerTools() {
        this.tool({ name: "get_applications", description: "List all Veracode applications", schema: { page: z.number().optional() },
            handler: async ({ page }) => { return await this.veracodeGet(`/applications?page=${page || 0}&size=50`); }
        });
        this.tool({ name: "get_application_details_by_name", description: "Get application details by name", schema: { appName: z.string() },
            handler: async ({ appName }) => { return await this.veracodeGet(`/applications?name=${encodeURIComponent(appName)}`); }
        });
        this.tool({ name: "search_applications", description: "Search applications by keyword", schema: { query: z.string() },
            handler: async ({ query }) => { return await this.veracodeGet(`/applications?name=${encodeURIComponent(query)}`); }
        });
        this.tool({ name: "get_findings", description: "Get security findings for an application", schema: { appGuid: z.string(), severity: z.number().optional() },
            handler: async ({ appGuid, severity }) => { let path = `/applications/${appGuid}/findings?size=50`; if (severity)
                path += `&severity=${severity}`; return await this.veracodeGet(path, "v2"); }
        });
        this.tool({ name: "get_scan_status", description: "Get latest scan status for an application", schema: { appGuid: z.string() },
            handler: async ({ appGuid }) => { return await this.veracodeGet(`/applications/${appGuid}/sandboxes`); }
        });
        this.tool({ name: "get_policy_status", description: "Get policy compliance status", schema: { appGuid: z.string() },
            handler: async ({ appGuid }) => { return await this.veracodeGet(`/applications/${appGuid}`); }
        });
        this.tool({ name: "get_sca_findings", description: "Get SCA (dependency) findings", schema: { appGuid: z.string() },
            handler: async ({ appGuid }) => { return await this.veracodeGet(`/applications/${appGuid}/findings?scan_type=SCA&size=100`, "v2"); }
        });
        this.tool({ name: "get_sast_findings", description: "Get SAST (code) findings", schema: { appGuid: z.string() },
            handler: async ({ appGuid }) => { return await this.veracodeGet(`/applications/${appGuid}/findings?scan_type=STATIC&size=100`, "v2"); }
        });
    }
}
new VeracodeServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });
