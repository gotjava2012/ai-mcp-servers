#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

/**
 * Normalize all package.json files for npm publishing.
 * Run: node scripts/normalize-packages.js
 */

import { readFileSync, writeFileSync, readdirSync, existsSync } from "fs";
import { resolve, basename } from "path";

const ROOT = resolve(import.meta.dirname, "..");
const PACKAGES_DIR = resolve(ROOT, "packages");
const REPO_URL = "https://github.com/gotjava2012/ai-mcp-servers";
const SCOPE = "@ai-mcp";

// Packages we own and should normalize
const OUR_PACKAGES = [
  "sdk", "jira-server", "git-server", "dynatrace-server", "veracode-server",
  "confluence-server", "postman-server", "eks-server", "helm-server",
  "oracle-banner-server", "servicenow-server", "spring-server",
  "xmatters-server", "kafka-server", "prisma-server", "local-llm",
];

// Third-party packages — leave alone
const SKIP = ["skills", "skillspector", "codebase-memory-mcp"];

function normalize() {
  let updated = 0;

  for (const dir of readdirSync(PACKAGES_DIR)) {
    if (SKIP.includes(dir)) continue;
    if (!OUR_PACKAGES.includes(dir)) continue;

    const pkgPath = resolve(PACKAGES_DIR, dir, "package.json");
    if (!existsSync(pkgPath)) continue;

    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    const oldName = pkg.name;
    const newName = `${SCOPE}/${dir}`;

    // --- Normalize fields ---
    pkg.name = newName;
    pkg.version = pkg.version || "3.0.0";
    pkg.license = "Elastic-2.0";
    pkg.type = "module";

    // Remove private flag — we want these publishable
    delete pkg.private;

    // Main + types + exports
    pkg.main = "./dist/index.js";
    pkg.types = "./dist/index.d.ts";
    pkg.exports = {
      ".": {
        types: "./dist/index.d.ts",
        import: "./dist/index.js",
      },
    };

    // Bin entry for servers (not SDK or local-llm)
    if (dir.endsWith("-server")) {
      pkg.bin = { [dir]: "./dist/index.js" };
    }

    // Files array — only publish dist + package.json + README
    pkg.files = ["dist", "README.md", "LICENSE"];

    // Scripts
    pkg.scripts = {
      build: "tsc",
      clean: "rm -rf dist",
      ...(dir.endsWith("-server") ? { start: "node dist/index.js" } : {}),
      prepublishOnly: "npm run build",
    };

    // Repository + homepage
    pkg.repository = {
      type: "git",
      url: `git+${REPO_URL}.git`,
      directory: `packages/${dir}`,
    };
    pkg.homepage = `${REPO_URL}/tree/main/packages/${dir}#readme`;
    pkg.bugs = { url: `${REPO_URL}/issues` };

    // Keywords
    pkg.keywords = ["mcp", "model-context-protocol", "ai", dir.replace("-server", ""), "kiro"];

    // Engines
    pkg.engines = { node: ">=20.0.0" };

    // publishConfig — public access for scoped packages
    pkg.publishConfig = { access: "public" };

    // Fix dependency references: @mcp/sdk → @ai-mcp/sdk (workspace protocol)
    if (pkg.dependencies) {
      const newDeps = {};
      for (const [dep, version] of Object.entries(pkg.dependencies)) {
        if (dep === "@mcp/sdk" || dep === "file:../sdk") {
          newDeps[`${SCOPE}/sdk`] = "workspace:*";
        } else if (dep.startsWith("@mcp/")) {
          newDeps[dep.replace("@mcp/", `${SCOPE}/`)] = "workspace:*";
        } else if (dep === "@ai-mcp/local-llm" && version.startsWith("file:")) {
          newDeps[dep] = "workspace:*";
        } else {
          newDeps[dep] = version;
        }
      }
      pkg.dependencies = newDeps;
    }

    // Order keys consistently
    const ordered = {};
    const keyOrder = [
      "name", "version", "description", "license", "type",
      "main", "types", "exports", "bin", "files",
      "scripts", "dependencies", "devDependencies", "peerDependencies",
      "engines", "repository", "homepage", "bugs", "keywords", "publishConfig",
    ];
    for (const key of keyOrder) {
      if (pkg[key] !== undefined) ordered[key] = pkg[key];
    }
    // Any remaining keys
    for (const key of Object.keys(pkg)) {
      if (!ordered[key]) ordered[key] = pkg[key];
    }

    writeFileSync(pkgPath, JSON.stringify(ordered, null, 2) + "\n");
    console.log(`✓ ${oldName} → ${newName}`);
    updated++;
  }

  console.log(`\nNormalized ${updated} packages.`);

  // Also update the gateway's dependency on local-llm
  const gwPath = resolve(ROOT, "gateway", "package.json");
  const gw = JSON.parse(readFileSync(gwPath, "utf-8"));
  if (gw.dependencies?.["@ai-mcp/local-llm"]) {
    gw.dependencies["@ai-mcp/local-llm"] = "workspace:*";
    writeFileSync(gwPath, JSON.stringify(gw, null, 2) + "\n");
    console.log("✓ gateway: updated @ai-mcp/local-llm → workspace:*");
  }
}

normalize();
