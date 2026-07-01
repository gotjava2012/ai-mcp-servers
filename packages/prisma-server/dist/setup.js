#!/usr/bin/env node
/**
 * Downloads and installs twistcli for local Prisma Cloud scanning.
 * Run: npm run setup --prefix packages/prisma-server
 */
import { execSync } from "child_process";
import { existsSync, mkdirSync, chmodSync } from "fs";
import { homedir, platform } from "os";
import { join } from "path";
const PRISMA_CONSOLE_URL = process.env.PRISMA_CONSOLE_URL || "https://us-east1.cloud.twistlock.com/us-2-158284817";
const BIN_DIR = join(homedir(), ".ai-mcp-servers", "bin");
const TWISTCLI_PATH = join(BIN_DIR, "twistcli");
async function main() {
    // Check Docker
    try {
        execSync("docker info", { stdio: "ignore" });
        console.log("✓ Docker is running");
    }
    catch {
        console.warn("⚠ Docker not running — required for prisma_scan_image");
        const os = platform();
        if (os === "darwin") {
            console.log("  Installing Docker via Homebrew...");
            try {
                execSync("brew install --cask docker", { stdio: "inherit" });
                console.log("  ✓ Docker installed. Open Docker Desktop to start the daemon.");
            }
            catch {
                console.error("  ✗ Auto-install failed. Install manually: https://docs.docker.com/desktop/install/mac-install/");
            }
        }
        else {
            console.error("  Install Docker: https://docs.docker.com/engine/install/");
        }
    }
    // Check/install twistcli
    if (existsSync(TWISTCLI_PATH)) {
        console.log(`✓ twistcli already installed at ${TWISTCLI_PATH}`);
        const version = execSync(`${TWISTCLI_PATH} --version`, { encoding: "utf-8" }).trim();
        console.log(`  Version: ${version}`);
        return;
    }
    const token = process.env.PRISMA_TOKEN;
    if (!token) {
        console.error("✗ PRISMA_TOKEN env var required to download twistcli");
        console.error("  Get one from: https://us-east1.cloud.twistlock.com/us-2-158284817");
        console.error("  Then: PRISMA_TOKEN=<token> npm run setup");
        process.exit(1);
    }
    mkdirSync(BIN_DIR, { recursive: true });
    // Determine OS-specific download path
    const os = platform();
    let urlPath = "/api/v1/util/twistcli"; // linux default
    if (os === "darwin")
        urlPath = "/api/v1/util/osx/twistcli";
    else if (os === "win32")
        urlPath = "/api/v1/util/windows/twistcli.exe";
    const url = `${PRISMA_CONSOLE_URL}${urlPath}`;
    console.log(`⏳ Downloading twistcli from ${url}...`);
    try {
        execSync(`curl -L -o "${TWISTCLI_PATH}" -H "Authorization: Bearer ${token}" "${url}" --connect-timeout 10 --max-time 120`, { stdio: "inherit" });
        chmodSync(TWISTCLI_PATH, 0o755);
        const version = execSync(`${TWISTCLI_PATH} --version`, { encoding: "utf-8" }).trim();
        console.log(`✓ Installed twistcli: ${version}`);
        console.log(`  Path: ${TWISTCLI_PATH}`);
    }
    catch (e) {
        console.error(`✗ Failed to download twistcli: ${e.message}`);
        process.exit(1);
    }
}
main();
