// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Preflight check — validates environment variables for all MCP servers.
 * Run: npm run preflight
 */

const checks = [
  { name: "Jira", vars: ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"] },
  { name: "Confluence", vars: ["CONFLUENCE_BASE_URL", "CONFLUENCE_EMAIL", "CONFLUENCE_API_TOKEN"] },
  { name: "GitHub", vars: ["GITHUB_TOKEN"] },
  { name: "Dynatrace (nonprod)", vars: ["DYNATRACE_NONPROD_BASE_URL", "DYNATRACE_NONPROD_API_TOKEN"] },
  { name: "Dynatrace (prod)", vars: ["DYNATRACE_PROD_BASE_URL", "DYNATRACE_PROD_API_TOKEN"] },
  { name: "Veracode", vars: ["VERACODE_API_ID", "VERACODE_API_KEY"] },
  { name: "Postman", vars: ["POSTMAN_API_KEY"] },
  { name: "xMatters", vars: ["XMATTERS_BASE_URL", "XMATTERS_USERNAME", "XMATTERS_PASSWORD"] },
  { name: "ServiceNow", vars: ["SNOW_INSTANCE_URL", "SNOW_USERNAME", "SNOW_PASSWORD"] },
  { name: "Oracle", vars: ["ORACLE_USER", "ORACLE_PASSWORD", "ORACLE_CONNECT_STRING"] },
  { name: "Octopus Deploy", vars: ["OCTOPUS_SERVER_URL", "OCTOPUS_API_KEY"] },
];

console.log("\n🔍 Preflight: Checking environment variables...\n");

let passed = 0;
let failed = 0;
let skipped = 0;

for (const { name, vars } of checks) {
  const missing = vars.filter((v) => !process.env[v]);
  if (missing.length === 0) {
    console.log(`  ✅ ${name}`);
    passed++;
  } else if (missing.length === vars.length) {
    console.log(`  ⬚  ${name} (not configured — server will be skipped)`);
    skipped++;
  } else {
    console.log(`  ⚠️  ${name} — missing: ${missing.join(", ")}`);
    failed++;
  }
}

console.log(`\n📊 Results: ${passed} ready, ${skipped} skipped, ${failed} incomplete\n`);

if (passed === 0) {
  console.log("⚠️  No servers are fully configured. Set environment variables and run again.");
  console.log("   See README.md for required variables per server.\n");
} else {
  console.log(`✅ Gateway will start with ${passed} server(s). Run: npm start\n`);
}

if (failed > 0) {
  console.log("💡 Tip: Store secrets in macOS Keychain:");
  console.log('   security add-generic-password -a "$USER" -s "key-name" -w "value" -U');
  console.log('   Then export in ~/.zshrc: export VAR="$(security find-generic-password -a "$USER" -s "key-name" -w)"\n');
}

process.exit(failed > 0 ? 1 : 0);