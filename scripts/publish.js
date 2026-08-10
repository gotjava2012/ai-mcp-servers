#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

/**
 * Publish all @ai-mcp packages to npm in the correct order.
 * 
 * Usage:
 *   node scripts/publish.js              # dry-run (default)
 *   node scripts/publish.js --run        # actually publish
 *   node scripts/publish.js --bump patch # bump version + publish
 *   node scripts/publish.js --bump minor
 *   node scripts/publish.js --only sdk   # publish single package
 * 
 * Prerequisites:
 *   npm login (must be logged in to npm registry)
 *   npm org must have @ai-mcp scope claimed
 */

import { execSync } from "child_process";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve } from "path";

const ROOT = resolve(import.meta.dirname, "..");

// Publish order matters — SDK first, then consumers
const PUBLISH_ORDER = [
  "packages/sdk",
  "packages/local-llm",
  "packages/jira-server",
  "packages/git-server",
  "packages/dynatrace-server",
  "packages/veracode-server",
  "packages/confluence-server",
  "packages/postman-server",
  "packages/eks-server",
  "packages/helm-server",
  "packages/oracle-banner-server",
  "packages/servicenow-server",
  "packages/spring-server",
  "packages/xmatters-server",
  "packages/kafka-server",
  "packages/prisma-server",
];

const args = process.argv.slice(2);
const dryRun = !args.includes("--run");
const bumpType = args.includes("--bump") ? args[args.indexOf("--bump") + 1] : null;
const onlyPkg = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;

function run(cmd, cwd = ROOT) {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", stdio: "pipe" }).trim();
  } catch (err) {
    console.error(`  ✗ Command failed: ${cmd}`);
    console.error(`    ${err.stderr?.trim() || err.message}`);
    return null;
  }
}

function bumpVersion(pkgPath, type) {
  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const [major, minor, patch] = pkg.version.split(".").map(Number);
  
  switch (type) {
    case "major": pkg.version = `${major + 1}.0.0`; break;
    case "minor": pkg.version = `${major}.${minor + 1}.0`; break;
    case "patch": pkg.version = `${major}.${minor}.${patch + 1}`; break;
    default: throw new Error(`Unknown bump type: ${type}`);
  }
  
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  return pkg.version;
}

function isPublished(name, version) {
  const result = run(`npm view ${name}@${version} version 2>/dev/null`);
  return result === version;
}

console.log(`\n📦 @ai-mcp publish${dryRun ? " (DRY RUN)" : ""}\n`);

if (dryRun) {
  console.log("  Pass --run to actually publish. This is a preview.\n");
}

// Step 1: Build everything
console.log("① Building all packages...");
const buildResult = run("npm run build");
if (buildResult === null && !dryRun) {
  console.error("Build failed — aborting publish.");
  process.exit(1);
}
console.log("  ✓ Build complete\n");

// Step 2: Publish each package in order
let published = 0;
let skipped = 0;
let errors = 0;

const packages = onlyPkg
  ? PUBLISH_ORDER.filter(p => p.includes(onlyPkg))
  : PUBLISH_ORDER;

console.log(`② Publishing ${packages.length} packages...\n`);

for (const pkgDir of packages) {
  const pkgPath = resolve(ROOT, pkgDir, "package.json");
  if (!existsSync(pkgPath)) {
    console.log(`  ⚠ ${pkgDir}: package.json not found — skipping`);
    skipped++;
    continue;
  }

  // Bump version if requested
  if (bumpType) {
    const newVersion = bumpVersion(pkgPath, bumpType);
    console.log(`  ↑ ${pkgDir}: bumped to ${newVersion}`);
  }

  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const { name, version } = pkg;

  // Check if already published
  if (!dryRun && isPublished(name, version)) {
    console.log(`  ○ ${name}@${version} — already published, skipping`);
    skipped++;
    continue;
  }

  if (dryRun) {
    console.log(`  → ${name}@${version} (would publish)`);
    published++;
  } else {
    console.log(`  → Publishing ${name}@${version}...`);
    const result = run("npm publish --access public", resolve(ROOT, pkgDir));
    if (result !== null) {
      console.log(`  ✓ ${name}@${version} published`);
      published++;
    } else {
      console.error(`  ✗ ${name}@${version} failed`);
      errors++;
    }
  }
}

// Summary
console.log(`\n─────────────────────────────────`);
console.log(`Published: ${published} | Skipped: ${skipped} | Errors: ${errors}`);
if (dryRun) {
  console.log(`\nRun with --run to actually publish.`);
}
console.log("");
