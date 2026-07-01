// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * v3 shim — forwards to legacy v2 server while incremental migration is in progress.
 * This server will be fully rewritten to use @mcp/sdk in a follow-up PR.
 */
import { resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const legacyPath = resolve(__dirname, "..", "..", "..", "postman-mcp-server", "index.js");

// Forward to legacy implementation
import(legacyPath).catch((err: Error) => {
  process.stderr.write(`[postman-server] Failed to load legacy server: ${err.message}\n`);
  process.exit(1);
});