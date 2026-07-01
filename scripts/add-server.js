// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Scaffold a new MCP server.
 * Run: npm run add-server <name>
 * Example: npm run add-server slack
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "fs";
import { resolve } from "path";

const ROOT = resolve(import.meta.dirname, "..");
const name = process.argv[2];

if (!name) {
  console.error("Usage: npm run add-server <name>");
  console.error("Example: npm run add-server slack");
  process.exit(1);
}

const pkgDir = resolve(ROOT, "packages", `${name}-server`);
const srcDir = resolve(pkgDir, "src");

if (existsSync(pkgDir)) {
  console.error(`❌ packages/${name}-server already exists`);
  process.exit(1);
}

mkdirSync(srcDir, { recursive: true });

// package.json
writeFileSync(resolve(pkgDir, "package.json"), JSON.stringify({
  name: `@mcp/${name}-server`,
  version: "3.0.0",
  private: true,
  type: "module",
  main: "dist/index.js",
  scripts: { build: "tsc", start: "node dist/index.js" },
  dependencies: { "@mcp/sdk": "*" },
  devDependencies: { typescript: "^5.0.0", "@types/node": "^20.0.0" },
}, null, 2) + "\n");

// tsconfig.json
writeFileSync(resolve(pkgDir, "tsconfig.json"), JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "node",
    outDir: "dist",
    rootDir: "src",
    strict: true,
    esModuleInterop: true,
    declaration: true,
  },
  include: ["src"],
}, null, 2) + "\n");

// src/index.ts
const upperName = name.charAt(0).toUpperCase() + name.slice(1);
writeFileSync(resolve(srcDir, "index.ts"), `import { McpServer, z, http } from "@mcp/sdk";

const ENV_PREFIX = "${name.toUpperCase()}";

class ${upperName}Server extends McpServer {
  constructor() {
    super({ name: "${name}-server", requiredEnv: [\`\${ENV_PREFIX}_API_TOKEN\`] });
    this.registerTools();
  }

  private registerTools() {
    this.tool({
      name: "${name}_example",
      description: "Example tool — replace with real implementation",
      schema: { query: z.string().describe("Search query") },
      handler: async ({ query }) => {
        // TODO: implement
        return { result: \`Searched for: \${query}\` };
      },
    });
  }
}

new ${upperName}Server().start();
`);

// Add to mcp-gateway.json
const configPath = resolve(ROOT, "mcp-gateway.json");
const config = JSON.parse(readFileSync(configPath, "utf-8"));
config.servers.push({
  name,
  command: "node",
  args: [`packages/${name}-server/dist/index.js`],
  toolPrefix: "",
});
writeFileSync(configPath, JSON.stringify(config, null, 4) + "\n");

// Add env var to .env.example
const envExample = resolve(ROOT, ".env.example");
const envContent = readFileSync(envExample, "utf-8");
writeFileSync(envExample, envContent + `\n# ${upperName}\n${name.toUpperCase()}_API_TOKEN=\n`);

console.log(`
✅ Created packages/${name}-server/
   ├── package.json
   ├── tsconfig.json
   └── src/index.ts

Next steps:
  1. Edit src/index.ts — add your tools
  2. Add -w packages/${name}-server to build:servers in root package.json
  3. Add env vars to scripts/preflight.js
  4. Build: npm run build -w packages/${name}-server
  5. Test: npm run start -w packages/${name}-server
`);