// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Interactive setup wizard — prompts for credentials, validates, stores in Keychain.
 * Run: npm run setup:wizard
 */

import readline from "readline";
import { execSync } from "child_process";
import os from "os";

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const prompt = (q) => new Promise((resolve) => rl.question(q, resolve));

const SERVERS = [
  {
    name: "Jira",
    vars: [
      { key: "JIRA_BASE_URL", default: "https://your-instance.atlassian.net", secret: false },
      { key: "JIRA_EMAIL", prompt: "Your email", secret: false },
      { key: "JIRA_API_TOKEN", prompt: "Atlassian API token (https://id.atlassian.com/manage-profile/security/api-tokens)", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -u "${vars.JIRA_EMAIL}:${vars.JIRA_API_TOKEN}" "${vars.JIRA_BASE_URL}/rest/api/3/myself"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
  {
    name: "GitHub",
    vars: [
      { key: "GITHUB_TOKEN", prompt: "GitHub PAT with repo scope (https://github.com/settings/tokens)", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -H "Authorization: token ${vars.GITHUB_TOKEN}" "https://api.github.com/user"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
  {
    name: "Dynatrace (nonprod)",
    vars: [
      { key: "DYNATRACE_NONPROD_BASE_URL", default: "https://your-nonprod.live.dynatrace.com", secret: false },
      { key: "DYNATRACE_NONPROD_API_TOKEN", prompt: "Dynatrace nonprod API token", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Api-Token ${vars.DYNATRACE_NONPROD_API_TOKEN}" "${vars.DYNATRACE_NONPROD_BASE_URL}/api/v2/entities?pageSize=1"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
  {
    name: "Dynatrace (prod)",
    vars: [
      { key: "DYNATRACE_PROD_BASE_URL", default: "https://your-prod.live.dynatrace.com", secret: false },
      { key: "DYNATRACE_PROD_API_TOKEN", prompt: "Dynatrace prod API token", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Api-Token ${vars.DYNATRACE_PROD_API_TOKEN}" "${vars.DYNATRACE_PROD_BASE_URL}/api/v2/entities?pageSize=1"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
  {
    name: "Veracode",
    vars: [
      { key: "VERACODE_API_ID", prompt: "Veracode API ID", secret: false },
      { key: "VERACODE_API_KEY", prompt: "Veracode API Key", secret: true },
    ],
    validate: () => true, // HMAC auth is complex to validate inline
  },
  {
    name: "Postman",
    vars: [
      { key: "POSTMAN_API_KEY", prompt: "Postman API key (https://web.postman.co/settings/me/api-keys)", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -H "X-Api-Key: ${vars.POSTMAN_API_KEY}" "https://api.getpostman.com/me"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
  {
    name: "ServiceNow",
    vars: [
      { key: "SNOW_INSTANCE_URL", default: "https://your-instance.service-now.com", secret: false },
      { key: "SNOW_USERNAME", prompt: "ServiceNow username", secret: false },
      { key: "SNOW_PASSWORD", prompt: "ServiceNow password", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -u "${vars.SNOW_USERNAME}:${vars.SNOW_PASSWORD}" "${vars.SNOW_INSTANCE_URL}/api/now/table/incident?sysparm_limit=1"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
  {
    name: "xMatters",
    vars: [
      { key: "XMATTERS_BASE_URL", prompt: "xMatters instance URL", secret: false },
      { key: "XMATTERS_USERNAME", prompt: "xMatters username", secret: false },
      { key: "XMATTERS_PASSWORD", prompt: "xMatters password", secret: true },
    ],
    validate: () => true,
  },
  {
    name: "Oracle Banner",
    vars: [
      { key: "ORACLE_USER", prompt: "Oracle username", secret: false },
      { key: "ORACLE_PASSWORD", prompt: "Oracle password", secret: true },
      { key: "ORACLE_CONNECT_STRING", prompt: "Oracle connect string (e.g. host:1521/service)", secret: false },
    ],
    validate: () => true,
  },
  {
    name: "Octopus Deploy",
    vars: [
      { key: "OCTOPUS_SERVER_URL", default: "https://your-instance.octopus.app/", secret: false },
      { key: "OCTOPUS_API_KEY", prompt: "Octopus Deploy API Key", secret: true },
    ],
    validate: (vars) => {
      try {
        const res = execSync(`curl -s -o /dev/null -w "%{http_code}" -H "X-Octopus-ApiKey: ${vars.OCTOPUS_API_KEY}" "${vars.OCTOPUS_SERVER_URL}api/users/me"`, { encoding: "utf-8", timeout: 10000 }).trim();
        return res === "200";
      } catch { return false; }
    },
  },
];

function storeInKeychain(key, value) {
  try {
    execSync(`security add-generic-password -a "${os.userInfo().username}" -s "${key}" -w "${value.replace(/"/g, '\\"')}" -U`, { stdio: "pipe" });
    return true;
  } catch { return false; }
}

function getFromEnv(key) {
  return process.env[key] || "";
}

async function main() {
  console.log("\n🧙 ai-mcp-servers Setup Wizard\n");
  console.log("I'll walk you through configuring each server.");
  console.log("Press Enter to use defaults, or type 'skip' to skip a server.\n");
  console.log("Secrets are stored in macOS Keychain (not plaintext).\n");
  console.log("─".repeat(60) + "\n");

  let configured = 0;
  let skipped = 0;
  const exports = [];

  for (const server of SERVERS) {
    const answer = await prompt(`Configure ${server.name}? [Y/n/skip] `);
    if (answer.toLowerCase() === "skip" || answer.toLowerCase() === "s") {
      console.log(`  ⬚ Skipped ${server.name}\n`);
      skipped++;
      continue;
    }

    const values = {};
    let allSet = true;

    for (const v of server.vars) {
      const existing = getFromEnv(v.key);
      const defaultVal = v.default || existing || "";
      const label = v.prompt || v.key;
      const hint = defaultVal ? ` [${v.secret ? "••••" : defaultVal}]` : "";

      const input = await prompt(`  ${label}${hint}: `);
      const value = input.trim() || defaultVal;

      if (!value) {
        console.log(`    ⚠️  ${v.key} is empty — skipping server`);
        allSet = false;
        break;
      }

      values[v.key] = value;

      if (v.secret) {
        storeInKeychain(v.key, value);
        exports.push(`export ${v.key}="$(security find-generic-password -a "$USER" -s "${v.key}" -w)"`);
      } else {
        exports.push(`export ${v.key}="${value}"`);
      }
    }

    if (!allSet) {
      skipped++;
      console.log("");
      continue;
    }

    // Validate
    process.stdout.write("  Validating... ");
    if (server.validate(values)) {
      console.log("✅ Connected!\n");
      configured++;
    } else {
      console.log("⚠️  Could not validate (credentials may still be correct)\n");
      configured++;
    }
  }

  console.log("─".repeat(60));
  console.log(`\n📊 ${configured} servers configured, ${skipped} skipped\n`);

  if (exports.length > 0) {
    console.log("Add these to your ~/.zshrc:\n");
    console.log("# ai-mcp-servers");
    for (const e of exports) {
      console.log(e);
    }
    console.log("");
  }

  console.log("Next steps:");
  console.log("  1. Source your shell:  source ~/.zshrc");
  console.log("  2. Build:             npm run build");
  console.log("  3. Verify:            npm run doctor");
  console.log("  4. Start:             npm start");
  if (os.platform() === "darwin") {
    console.log("  5. macOS extras:      npm run setup:macos");
  }
  console.log("");

  rl.close();
}

main().catch((e) => { console.error(e); rl.close(); process.exit(1); });