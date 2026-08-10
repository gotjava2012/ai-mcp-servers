#!/usr/bin/env node
import { WguMcpServer, z, http } from "@wgu/mcp-sdk";
import { execSync, spawnSync } from "child_process";
import { existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";
const PRISMA_CONSOLE_URL = process.env.PRISMA_CONSOLE_URL || "https://us-east1.cloud.twistlock.com/us-2-158284817";
const TWISTCLI_PATH = join(homedir(), ".ai-mcp-servers", "bin", "twistcli");
class PrismaServer extends WguMcpServer {
    constructor() {
        super({ name: "prisma", version: "3.0.0", requiredEnv: ["PRISMA_TOKEN"] });
        this.registerTools();
    }
    token() { return process.env.PRISMA_TOKEN || ""; }
    headers() { return { Authorization: `Bearer ${this.token()}`, Accept: "application/json" }; }
    ensureTwistcli() {
        if (!existsSync(TWISTCLI_PATH))
            throw new Error(`twistcli not installed. Run: npm run setup --prefix packages/prisma-server`);
        this.autoUpdate();
        return TWISTCLI_PATH;
    }
    autoUpdate() {
        // Fire and forget — runs in background, doesn't block the scan
        const token = this.token();
        (async () => {
            try {
                const local = execSync(`"${TWISTCLI_PATH}" --version`, { encoding: "utf-8" }).trim();
                const r = spawnSync("curl", ["-s", "-H", `Authorization: Bearer ${token}`, `${PRISMA_CONSOLE_URL}/api/v1/version`], { encoding: "utf-8", timeout: 10000 });
                if (r.status === 0 && r.stdout) {
                    const consoleVersion = r.stdout.replace(/"/g, "").trim();
                    if (consoleVersion && !local.includes(consoleVersion)) {
                        process.stderr.write(`[prisma] Updating twistcli in background: ${local} → ${consoleVersion}\n`);
                        const urlPath = process.platform === "darwin" ? "/api/v1/util/osx/twistcli" : "/api/v1/util/twistcli";
                        execSync(`curl -sL -o "${TWISTCLI_PATH}.tmp" -H "Authorization: Bearer ${token}" "${PRISMA_CONSOLE_URL}${urlPath}" && mv "${TWISTCLI_PATH}.tmp" "${TWISTCLI_PATH}" && chmod +x "${TWISTCLI_PATH}"`, { timeout: 120000 });
                        process.stderr.write(`[prisma] Updated twistcli to ${consoleVersion}\n`);
                    }
                }
            }
            catch { /* non-fatal */ }
        })();
    }
    registerTools() {
        this.tool({
            name: "prisma_scan_image",
            description: "Scan a Docker image for vulnerabilities using twistcli",
            schema: { image: z.string().describe("Docker image name:tag to scan") },
            handler: async ({ image }) => {
                const cli = this.ensureTwistcli();
                const dockerCheck = spawnSync("docker", ["info"], { encoding: "utf-8", timeout: 10000 });
                if (dockerCheck.status !== 0)
                    throw new Error("Docker is not running. Start Docker Desktop and try again.");
                const result = spawnSync(cli, ["images", "scan", "--address", PRISMA_CONSOLE_URL, "--token", this.token(), "--details", image], { encoding: "utf-8", timeout: 300000 });
                if (result.error)
                    throw new Error(`Scan failed: ${result.error.message}`);
                return result.stdout + (result.stderr || "");
            },
        });
        this.tool({
            name: "prisma_scan_serverless",
            description: "Scan a JAR/ZIP file for vulnerabilities using twistcli (serverless scan)",
            schema: { file: z.string().describe("Path to JAR or ZIP file to scan") },
            handler: async ({ file }) => {
                const cli = this.ensureTwistcli();
                const result = spawnSync(cli, ["serverless", "scan", "--address", PRISMA_CONSOLE_URL, "--token", this.token(), "--details", file], { encoding: "utf-8", timeout: 300000 });
                if (result.error)
                    throw new Error(`Scan failed: ${result.error.message}`);
                return result.stdout + (result.stderr || "");
            },
        });
        this.tool({
            name: "prisma_scan_iac",
            description: "Scan Infrastructure-as-Code (Terraform, CloudFormation) for misconfigurations",
            schema: { path: z.string().describe("Path to IaC file or directory") },
            handler: async ({ path }) => {
                const cli = this.ensureTwistcli();
                const result = spawnSync(cli, ["iac", "scan", "--address", PRISMA_CONSOLE_URL, "--token", this.token(), "--details", path], { encoding: "utf-8", timeout: 300000 });
                if (result.error)
                    throw new Error(`Scan failed: ${result.error.message}`);
                return result.stdout + (result.stderr || "");
            },
        });
        this.tool({
            name: "prisma_get_token",
            description: "Get a fresh Prisma Cloud token (tokens expire after 1 hour). Provide username/password or use existing PRISMA_TOKEN.",
            schema: {
                username: z.string().optional().describe("Prisma Cloud username"),
                password: z.string().optional().describe("Prisma Cloud password/access key"),
            },
            handler: async ({ username, password }) => {
                if (!username || !password)
                    return { note: "Current token expires in ~1 hour. Re-generate from Prisma Cloud console or provide username/password." };
                const r = await http.post(`${PRISMA_CONSOLE_URL}/api/v1/authenticate`, { username, password }, { "Content-Type": "application/json" });
                if (!r.ok)
                    throw new Error(`Auth failed: ${r.status} ${r.body.slice(0, 200)}`);
                const data = r.json();
                return { token: data.token, note: "Token valid for 1 hour. Set PRISMA_TOKEN env var to use it." };
            },
        });
    }
}
new PrismaServer().start().catch(e => { process.stderr.write(`Fatal: ${e.message}\n`); process.exit(1); });
