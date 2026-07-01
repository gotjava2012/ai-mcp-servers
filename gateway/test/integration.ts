#!/usr/bin/env node

/**
 * Integration test for mcp-gateway.
 * Spawns the gateway with test child servers and exercises all scenarios.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.log(`  ✗ ${msg}`);
  }
}

async function main() {
  console.log("Starting MCP Gateway integration tests...\n");

  // Start the gateway as a child process
  const transport = new StdioClientTransport({
    command: "node",
    args: [resolve(projectRoot, "dist/gateway.js"), resolve(projectRoot, "test/test-config.json")],
    cwd: projectRoot,
  });

  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(transport);

  // --- Test 1: listTools returns all tools from both children ---
  console.log("Test: listTools");
  const { tools } = await client.listTools();
  assert(tools.length === 5, `Expected 5 tools, got ${tools.length}`);

  const toolNames = tools.map((t) => t.name);
  assert(toolNames.includes("alpha_echo"), "Has alpha_echo");
  assert(toolNames.includes("alpha_add"), "Has alpha_add");
  assert(toolNames.includes("alpha_fail"), "Has alpha_fail");
  assert(toolNames.includes("beta_greet"), "Has beta_greet");
  assert(toolNames.includes("beta_timestamp"), "Has beta_timestamp");

  // --- Test 2: Tool descriptions include server name ---
  console.log("\nTest: Tool descriptions prefixed with server name");
  const echoTool = tools.find((t) => t.name === "alpha_echo");
  assert(echoTool?.description?.startsWith("[alpha]") === true, "Description prefixed with [alpha]");

  const greetTool = tools.find((t) => t.name === "beta_greet");
  assert(greetTool?.description?.startsWith("[beta]") === true, "Description prefixed with [beta]");

  // --- Test 3: callTool routes to correct child (alpha_echo) ---
  console.log("\nTest: callTool routing - alpha_echo");
  const echoResult = await client.callTool({ name: "alpha_echo", arguments: { message: "hello world" } });
  const echoText = (echoResult.content as any[])[0]?.text;
  assert(echoText === "Echo: hello world", `Expected 'Echo: hello world', got '${echoText}'`);

  // --- Test 4: callTool routes to correct child (alpha_add) ---
  console.log("\nTest: callTool routing - alpha_add");
  const addResult = await client.callTool({ name: "alpha_add", arguments: { a: 3, b: 7 } });
  const addText = (addResult.content as any[])[0]?.text;
  assert(addText === "10", `Expected '10', got '${addText}'`);

  // --- Test 5: callTool routes to second child (beta_greet) ---
  console.log("\nTest: callTool routing - beta_greet");
  const greetResult = await client.callTool({ name: "beta_greet", arguments: { name: "Michael" } });
  const greetText = (greetResult.content as any[])[0]?.text;
  assert(greetText === "Hello, Michael!", `Expected 'Hello, Michael!', got '${greetText}'`);

  // --- Test 6: callTool routes to second child (beta_timestamp) ---
  console.log("\nTest: callTool routing - beta_timestamp");
  const tsResult = await client.callTool({ name: "beta_timestamp", arguments: {} });
  const tsText = (tsResult.content as any[])[0]?.text;
  assert(tsText?.includes("2026") === true, `Timestamp contains year: ${tsText}`);

  // --- Test 7: Error handling - child throws ---
  console.log("\nTest: Error handling - child throws");
  const failResult = await client.callTool({ name: "alpha_fail", arguments: {} });
  assert(failResult.isError === true, "isError is true");
  const failText = (failResult.content as any[])[0]?.text;
  assert(failText?.includes("Intentional failure") === true, `Error message propagated: ${failText}`);

  // --- Test 8: Unknown tool ---
  console.log("\nTest: Unknown tool");
  const unknownResult = await client.callTool({ name: "nonexistent_tool", arguments: {} });
  assert(unknownResult.isError === true, "isError is true for unknown tool");
  const unknownText = (unknownResult.content as any[])[0]?.text;
  assert(unknownText?.includes("Unknown tool") === true, `Unknown tool error: ${unknownText}`);

  // --- Summary ---
  console.log(`\n${"=".repeat(40)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log(`${"=".repeat(40)}`);

  await client.close();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Test runner failed:", err.message);
  process.exit(1);
});
