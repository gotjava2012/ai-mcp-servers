// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Print all registered tools across all servers.
 * Run: npm run catalog
 */

import { readFileSync } from "fs";
import { resolve } from "path";
import { execSync } from "child_process";

const ROOT = resolve(import.meta.dirname, "..");
const config = JSON.parse(readFileSync(resolve(ROOT, "mcp-gateway.json"), "utf-8"));

console.log("\n📋 Tool Catalog\n");
console.log(`${"Server".padEnd(20)} ${"Tool".padEnd(40)} Description`);
console.log(`${"─".repeat(20)} ${"─".repeat(40)} ${"─".repeat(50)}`);

let totalTools = 0;

for (const server of config.servers) {
  const entryPoint = resolve(ROOT, server.args[0]);
  try {
    // Extract tool registrations from the source/dist
    const content = readFileSync(entryPoint, "utf-8");
    const toolMatches = content.matchAll(/name:\s*["'`]([^"'`]+)["'`][\s\S]*?description:\s*["'`]([^"'`]+)["'`]/g);

    let serverTools = 0;
    for (const match of toolMatches) {
      const [, toolName, description] = match;
      if (toolName && description) {
        const serverLabel = serverTools === 0 ? server.name : "";
        console.log(`${serverLabel.padEnd(20)} ${toolName.padEnd(40)} ${description.slice(0, 50)}`);
        serverTools++;
        totalTools++;
      }
    }
    if (serverTools === 0) {
      console.log(`${server.name.padEnd(20)} ${"(tools registered dynamically)".padEnd(40)}`);
    }
  } catch {
    console.log(`${server.name.padEnd(20)} ${"(not built or not found)".padEnd(40)}`);
  }
}

console.log(`\n📊 Total: ${totalTools} tools across ${config.servers.length} servers\n`);