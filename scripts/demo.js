// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Demo — runs safe read-only calls to prove the gateway works.
 * Run: npm run demo
 */

import { execSync } from "child_process";

const demos = [
  { name: "Jira", cmd: `curl -s -u "${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}" "${process.env.JIRA_BASE_URL}/rest/api/3/myself" 2>/dev/null`, parse: (d) => `Logged in as: ${d.displayName} (${d.emailAddress})` },
  { name: "GitHub", cmd: `curl -s -H "Authorization: token ${process.env.GITHUB_TOKEN}" "https://api.github.com/user" 2>/dev/null`, parse: (d) => `Logged in as: ${d.login} (${d.name})` },
  { name: "Dynatrace", cmd: `curl -s -H "Authorization: Api-Token ${process.env.DYNATRACE_NONPROD_API_TOKEN}" "${process.env.DYNATRACE_NONPROD_BASE_URL}/api/v2/entities?pageSize=1&entitySelector=type(SERVICE)" 2>/dev/null`, parse: (d) => `Connected — ${d.totalCount} services monitored` },
  { name: "Postman", cmd: `curl -s -H "X-Api-Key: ${process.env.POSTMAN_API_KEY}" "https://api.getpostman.com/me" 2>/dev/null`, parse: (d) => `Logged in as: ${d.user?.username || "unknown"}` },
];

console.log("\n🎬 Demo — testing connections\n");

let passed = 0;
for (const demo of demos) {
  if (!demo.cmd.includes("undefined") && !demo.cmd.includes("null")) {
    try {
      const raw = execSync(demo.cmd, { encoding: "utf-8", timeout: 10000 });
      const data = JSON.parse(raw);
      if (data.error || data.message === "Bad credentials") throw new Error(data.message || data.error);
      console.log(`  ✅ ${demo.name}: ${demo.parse(data)}`);
      passed++;
    } catch (e) {
      console.log(`  ❌ ${demo.name}: ${e.message || "connection failed"}`);
    }
  } else {
    console.log(`  ⬚  ${demo.name}: not configured`);
  }
}

console.log(`\n📊 ${passed}/${demos.length} servers responding\n`);