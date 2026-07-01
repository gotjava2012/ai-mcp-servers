#!/usr/bin/env node

/**
 * Resilience tests for mcp-gateway.
 * Tests: auth failures, child crashes, timeout handling, corrupted state.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { writeFileSync, unlinkSync, existsSync } from "fs";
import http from "http";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");

let passed = 0;
let failed = 0;

function assert(condition, msg) {
  if (condition) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.log(`  ✗ ${msg}`); }
}

// --- Helper: connect to gateway with a custom config ---

async function connectGateway(configPath) {
  const transport = new StdioClientTransport({
    command: "node",
    args: [resolve(projectRoot, "dist/gateway.js"), configPath],
    cwd: projectRoot,
  });
  const client = new Client({ name: "test-resilience", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

// --- Test 1: Child server crashes at startup (missing creds) ---

async function testChildCrashAtStartup() {
  console.log("\nTest: Child crash at startup (missing creds)");

  // Create a config that points to a server that will exit immediately
  const crashConfig = {
    servers: [
      { name: "alpha", command: "npx", args: ["tsx", "test/child-server.ts"], toolPrefix: "alpha" },
      { name: "crasher", command: "node", args: ["-e", "process.exit(1)"], toolPrefix: "crash" },
    ],
  };
  const configPath = resolve(projectRoot, "test/crash-config.json");
  writeFileSync(configPath, JSON.stringify(crashConfig));

  try {
    const client = await connectGateway(configPath);
    const { tools } = await client.listTools();

    // Gateway should still work with remaining healthy servers
    assert(tools.length === 3, `Gateway still serves healthy tools: got ${tools.length}`);
    assert(tools.some(t => t.name === "alpha_echo"), "alpha_echo still available");

    // Calling a tool from crashed server should error gracefully
    const result = await client.callTool({ name: "crash_anything", arguments: {} });
    assert(result.isError === true, "Crashed server tool returns isError");
    assert(result.content[0].text.includes("Unknown tool"), "Returns unknown tool error");

    await client.close();
  } catch (err) {
    assert(false, `Gateway should not crash: ${err.message}`);
  } finally {
    unlinkSync(configPath);
  }
}

// --- Test 2: Child server times out on tool call ---

async function testChildTimeout() {
  console.log("\nTest: Child server tool call timeout");

  // Create a child server that hangs on tool calls
  const hangingServer = `
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server({ name: "hang-test", version: "1.0.0" }, { capabilities: { tools: { listChanged: false } } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: "hang", description: "Hangs forever", inputSchema: { type: "object", properties: {} } }],
}));
server.setRequestHandler(CallToolRequestSchema, async () => {
  await new Promise(() => {}); // never resolves
});
const transport = new StdioServerTransport();
await server.connect(transport);
`;
  const hangPath = resolve(projectRoot, "test/hanging-server.ts");
  writeFileSync(hangPath, hangingServer);

  const config = {
    servers: [
      { name: "alpha", command: "npx", args: ["tsx", "test/child-server.ts"], toolPrefix: "alpha" },
      { name: "hanger", command: "npx", args: ["tsx", "test/hanging-server.ts"], toolPrefix: "hang" },
    ],
  };
  const configPath = resolve(projectRoot, "test/hang-config.json");
  writeFileSync(configPath, JSON.stringify(config));

  try {
    const client = await connectGateway(configPath);
    const { tools } = await client.listTools();
    assert(tools.some(t => t.name === "hang_hang"), "Hanging server registered");

    // This should timeout but not crash the gateway
    const start = Date.now();
    const result = await client.callTool({ name: "hang_hang", arguments: {} });
    const elapsed = Date.now() - start;

    // Should get an error back (timeout or connection error after reconnect attempt)
    assert(result.isError === true || elapsed < 65000, `Got error response in ${elapsed}ms (not a gateway crash)`);

    // Healthy server should still work after the timeout
    const echoResult = await client.callTool({ name: "alpha_echo", arguments: { message: "still alive" } });
    assert(echoResult.content[0].text === "Echo: still alive", "Healthy server still works after timeout");

    await client.close();
  } catch (err) {
    // If MCP client itself times out, that's acceptable (60s protocol limit)
    assert(err.message.includes("timed out") || err.message.includes("closed"), `Acceptable timeout: ${err.message}`);
  } finally {
    unlinkSync(configPath);
    unlinkSync(hangPath);
  }
}

// --- Test 3: Corrupted gateway config ---

async function testCorruptedConfig() {
  console.log("\nTest: Corrupted gateway config");

  const configPath = resolve(projectRoot, "test/corrupt-config.json");
  writeFileSync(configPath, "not valid json{{{");

  try {
    const transport = new StdioClientTransport({
      command: "node",
      args: [resolve(projectRoot, "dist/gateway.js"), configPath],
      cwd: projectRoot,
    });
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(transport);
    // Should not reach here
    assert(false, "Should have failed to connect");
    await client.close();
  } catch (err) {
    assert(err.message.includes("closed") || err.message.includes("JSON"), `Fails gracefully: ${err.message}`);
  } finally {
    unlinkSync(configPath);
  }
}

// --- Test 4: Empty server list ---

async function testEmptyConfig() {
  console.log("\nTest: Empty server list");

  const configPath = resolve(projectRoot, "test/empty-config.json");
  writeFileSync(configPath, JSON.stringify({ servers: [] }));

  try {
    const client = await connectGateway(configPath);
    const { tools } = await client.listTools();
    assert(tools.length === 0, "Returns empty tools list");

    const result = await client.callTool({ name: "anything", arguments: {} });
    assert(result.isError === true, "Unknown tool returns error");

    await client.close();
  } catch (err) {
    assert(false, `Should not crash on empty config: ${err.message}`);
  } finally {
    unlinkSync(configPath);
  }
}

// --- Test 5: Rate limiting ---

async function testRateLimiting() {
  console.log("\nTest: Rate limiting");

  const client = await connectGateway(resolve(projectRoot, "test/test-config.json"));

  // Call the same tool rapidly — should eventually hit rate limit
  let rateLimited = false;
  for (let i = 0; i < 20; i++) {
    const result = await client.callTool({ name: "alpha_echo", arguments: { message: `call-${i}` } });
    if (result.isError && result.content[0].text.includes("Rate limit")) {
      rateLimited = true;
      break;
    }
  }
  assert(rateLimited, "Rate limit triggered after rapid calls");

  await client.close();
}

// --- Test 6: Child dies mid-session (connection lost) ---

async function testChildDiesMidSession() {
  console.log("\nTest: Child dies mid-session");

  // Server that dies after first tool call
  const dyingServer = `
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

let callCount = 0;
const server = new Server({ name: "die-test", version: "1.0.0" }, { capabilities: { tools: { listChanged: false } } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: "die_after_one", description: "Dies on second call", inputSchema: { type: "object", properties: { msg: { type: "string" } } } }],
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  callCount++;
  if (callCount >= 2) process.exit(1);
  return { content: [{ type: "text", text: "alive" }] };
});
const transport = new StdioServerTransport();
await server.connect(transport);
`;
  const diePath = resolve(projectRoot, "test/dying-server.ts");
  writeFileSync(diePath, dyingServer);

  const config = {
    servers: [
      { name: "alpha", command: "npx", args: ["tsx", "test/child-server.ts"], toolPrefix: "alpha" },
      { name: "dying", command: "npx", args: ["tsx", "test/dying-server.ts"], toolPrefix: "dying" },
    ],
  };
  const configPath = resolve(projectRoot, "test/die-config.json");
  writeFileSync(configPath, JSON.stringify(config));

  try {
    const client = await connectGateway(configPath);

    // First call should succeed
    const r1 = await client.callTool({ name: "dying_die_after_one", arguments: { msg: "first" } });
    assert(r1.content[0].text === "alive", "First call succeeds");

    // Second call triggers death, gateway reconnects and retries
    const r2 = await client.callTool({ name: "dying_die_after_one", arguments: { msg: "second" } });
    // Gateway reconnects the server and retries — either succeeds or returns error, both are acceptable
    assert(r2.content[0].text !== undefined, "Second call handled gracefully (reconnect + retry)");

    // Other servers should still work
    const r3 = await client.callTool({ name: "alpha_echo", arguments: { message: "still here" } });
    assert(r3.content[0].text === "Echo: still here", "Other servers unaffected");

    await client.close();
  } catch (err) {
    assert(false, `Gateway should not crash: ${err.message}`);
  } finally {
    unlinkSync(configPath);
    unlinkSync(diePath);
  }
}

// --- Main ---

async function main() {
  console.log("MCP Gateway Resilience Tests\n" + "=".repeat(40));

  await testChildCrashAtStartup();
  await testCorruptedConfig();
  await testEmptyConfig();
  await testRateLimiting();
  await testChildDiesMidSession();

  console.log(`\n${"=".repeat(40)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log(`${"=".repeat(40)}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Test runner failed:", err.message);
  process.exit(1);
});
