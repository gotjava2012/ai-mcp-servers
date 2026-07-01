// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Generate shell completions for tool names.
 * Run: npm run completions >> ~/.zshrc
 * Then: mcp <tab> shows all available tools
 */

import { readFileSync } from "fs";
import { resolve } from "path";

const ROOT = resolve(import.meta.dirname, "..");
const CONFIG = JSON.parse(readFileSync(resolve(ROOT, "mcp-gateway.json"), "utf-8"));

// Extract tool names from all server dist files
const tools = [];
for (const server of CONFIG.servers) {
  const entryPoint = resolve(ROOT, server.args?.[0] || "");
  try {
    const content = readFileSync(entryPoint, "utf-8");
    const matches = content.matchAll(/name:\s*["'`]([^"'`]+)["'`]/g);
    for (const match of matches) {
      if (match[1] && !match[1].includes(" ")) tools.push(match[1]);
    }
  } catch {}
}

const uniqueTools = [...new Set(tools)].sort();

if (process.argv.includes("--list")) {
  uniqueTools.forEach((t) => console.log(t));
  process.exit(0);
}

// Output zsh completion function
console.log(`# ai-mcp-servers tool completions (add to ~/.zshrc)
_mcp_tools() {
  local tools=(
    ${uniqueTools.map((t) => `"${t}"`).join("\n    ")}
  )
  compadd -a tools
}
compdef _mcp_tools mcp

# Alias for quick tool lookup
mcp() {
  echo "Available tools: ${uniqueTools.length}"
  echo "Filter: mcp <pattern>"
  if [ -n "$1" ]; then
    echo "${uniqueTools.join("\\n")}" | grep -i "$1"
  fi
}`);