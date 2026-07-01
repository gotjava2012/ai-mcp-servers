// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Dynatrace SSO Login — Opens browser for PingFederate/SSO auth,
 * captures the OAuth token, and stores it in keychain for MCP server use.
 * 
 * Usage: node scripts/dynatrace-sso-login.js [--env prod|nonprod]
 */

import { createServer } from "http";
import { execSync } from "child_process";
import { randomBytes, createHash } from "crypto";
import { URL } from "url";

const ENV = process.argv.includes("--env") ? process.argv[process.argv.indexOf("--env") + 1] : "prod";
const PORT = 8919; // Local callback port
const REDIRECT_URI = `http://localhost:${PORT}/callback`;

// Dynatrace SSO endpoints
const AUTH_URL = "https://sso.dynatrace.com/oauth2/authorize";
const TOKEN_URL = "https://sso.dynatrace.com/sso/oauth2/token";

// OAuth client - needs to be an Authorization Code client
// If you don't have one, a Dynatrace admin creates it at:
// Account Management → Identity & Access Management → OAuth clients → Create client (Authorization Code)
const CLIENT_ID = getKeychainValue("DYNATRACE_OAUTH_CLIENT_ID");
const CLIENT_SECRET = getKeychainValue("DYNATRACE_OAUTH_CLIENT_SECRET");

const DT_ENV_URL = ENV === "prod"
  ? "https://your-prod.apps.dynatrace.com"
  : "https://your-nonprod.apps.dynatrace.com";

// Scopes needed for log access
const SCOPES = "storage:logs:read storage:events:read storage:metrics:read openid email profile offline_access";

function getKeychainValue(key) {
  try {
    return execSync(`security find-generic-password -s "${key}" -w 2>/dev/null`, { encoding: "utf-8" }).trim();
  } catch { return ""; }
}

function setKeychainValue(key, value) {
  try { execSync(`security delete-generic-password -s "${key}" 2>/dev/null`); } catch {}
  execSync(`security add-generic-password -a "$USER" -s "${key}" -w "${value}"`);
}

// PKCE
function generatePKCE() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function main() {
  if (!CLIENT_ID) {
    console.error("❌ No DYNATRACE_OAUTH_CLIENT_ID in keychain.");
    console.error("");
    console.error("To fix this, a Dynatrace admin needs to create an Authorization Code OAuth client:");
    console.error("  1. Go to https://myaccount.dynatrace.com");
    console.error("  2. Identity & Access Management → OAuth clients → Create client");
    console.error("  3. Grant type: Authorization Code");
    console.error("  4. Environment: your Dynatrace environment");
    console.error(`  5. Redirect URI: ${REDIRECT_URI}`);
    console.error("  6. Scopes: storage:logs:read, storage:events:read, storage:metrics:read");
    console.error("");
    console.error("Then store the client ID and secret:");
    console.error("  security add-generic-password -a $USER -s DYNATRACE_SSO_CLIENT_ID -w <client-id>");
    console.error("  security add-generic-password -a $USER -s DYNATRACE_SSO_CLIENT_SECRET -w <secret>");
    process.exit(1);
  }

  const { verifier, challenge } = generatePKCE();
  const state = randomBytes(16).toString("hex");

  // Build authorization URL
  const authUrl = new URL(AUTH_URL);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
  authUrl.searchParams.set("scope", SCOPES);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  console.log(`\n🔐 Dynatrace SSO Login (${ENV})`);
  console.log("Opening browser for authentication...\n");

  // Start local server to capture callback
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (url.pathname === "/callback") {
      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");

      if (returnedState !== state) {
        res.writeHead(400); res.end("State mismatch — possible CSRF attack");
        server.close();
        return;
      }

      if (!code) {
        const error = url.searchParams.get("error_description") || url.searchParams.get("error") || "No code returned";
        res.writeHead(400); res.end(`Authentication failed: ${error}`);
        console.error(`❌ ${error}`);
        server.close();
        return;
      }

      // Exchange code for tokens
      try {
        const tokenResponse = await fetch(TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: REDIRECT_URI,
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            code_verifier: verifier,
          }),
        });

        const tokens = await tokenResponse.json();

        if (tokens.access_token) {
          // Store tokens in keychain
          setKeychainValue(`DYNATRACE_SSO_ACCESS_TOKEN_${ENV.toUpperCase()}`, tokens.access_token);
          if (tokens.refresh_token) {
            setKeychainValue(`DYNATRACE_SSO_REFRESH_TOKEN_${ENV.toUpperCase()}`, tokens.refresh_token);
          }
          setKeychainValue(`DYNATRACE_SSO_TOKEN_EXPIRY_${ENV.toUpperCase()}`, String(Date.now() + (tokens.expires_in * 1000)));

          console.log(`✓ Authenticated successfully!`);
          console.log(`  Access token stored (expires in ${tokens.expires_in}s)`);
          if (tokens.refresh_token) console.log(`  Refresh token stored (for auto-renewal)`);
          console.log(`  Scopes: ${tokens.scope || SCOPES}`);
          console.log(`\n  Logs are now accessible via the Dynatrace MCP server.`);

          res.writeHead(200, { "Content-Type": "text/html" });
          res.end("<html><body><h2>✓ Dynatrace SSO Login Successful</h2><p>You can close this tab.</p><script>window.close()</script></body></html>");
        } else {
          console.error(`❌ Token exchange failed: ${tokens.error_description || tokens.error}`);
          res.writeHead(400); res.end(`Token exchange failed: ${tokens.error_description || tokens.error}`);
        }
      } catch (err) {
        console.error(`❌ Token exchange error: ${err.message}`);
        res.writeHead(500); res.end(`Error: ${err.message}`);
      }

      server.close();
    }
  });

  server.listen(PORT, () => {
    // Open browser
    execSync(`open "${authUrl.toString()}"`);
    console.log(`Waiting for SSO callback on http://localhost:${PORT}/callback...`);
    console.log("(If browser didn't open, paste this URL manually):");
    console.log(`  ${authUrl.toString()}\n`);
  });

  // Timeout after 2 minutes
  setTimeout(() => {
    console.error("\n⏰ Timeout — no SSO callback received in 2 minutes.");
    server.close();
    process.exit(1);
  }, 120000);
}

main();