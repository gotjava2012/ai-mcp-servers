// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools.js";

const POSTMAN_API_KEY = process.env.POSTMAN_API_KEY;
if (!POSTMAN_API_KEY) {
  console.error("POSTMAN_API_KEY env var is required");
  process.exit(1);
}

const server = new McpServer({ name: "postman-mcp-server", version: "1.0.0" });
registerTools(server, POSTMAN_API_KEY);

const transport = new StdioServerTransport();
await server.connect(transport);