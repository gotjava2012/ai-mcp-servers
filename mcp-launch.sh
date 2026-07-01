#!/bin/bash
# Universal MCP server launcher - sources latest env vars before starting
# Usage: mcp-launch.sh <path-to-index.js> [args...]
set -a
source "$HOME/.zshrc" 2>/dev/null
set +a

# Helper: export from Keychain only if the key exists (never clobber with empty)
keychain_export() {
  local var_name="$1" key_name="${2:-$1}" account="${3:-$USER}"
  local val
  val=$(security find-generic-password -a "$account" -s "$key_name" -w 2>/dev/null)
  [ -n "$val" ] && export "$var_name"="$val"
}

# Helper: export from Keychain without -a (account) flag
keychain_export_no_account() {
  local var_name="$1" key_name="$2"
  local val
  val=$(security find-generic-password -s "$key_name" -w 2>/dev/null)
  [ -n "$val" ] && export "$var_name"="$val"
}

# Load secrets from macOS Keychain (never stored on disk)
# Only exports if the key actually exists — won't clobber mcp.json env values
keychain_export VERACODE_API_ID "veracode-api-id"
keychain_export VERACODE_API_KEY "veracode-api-secret"
keychain_export SNOW_USERNAME
keychain_export SNOW_PASSWORD
keychain_export SNOW_INSTANCE_URL
keychain_export ORACLE_USER
keychain_export ORACLE_PASSWORD
keychain_export JIRA_EMAIL "CONFLUENCE_EMAIL"
keychain_export CONFLUENCE_EMAIL
keychain_export GITHUB_TOKEN
keychain_export DYNATRACE_API_TOKEN
keychain_export DYNATRACE_NONPROD_API_TOKEN
keychain_export DYNATRACE_PROD_API_TOKEN
keychain_export POSTMAN_API_KEY
keychain_export OCTOPUS_API_KEY
keychain_export XMATTERS_API_KEY
keychain_export XMATTERS_API_SECRET

# Tokens stored without account flag
keychain_export_no_account JIRA_API_TOKEN "jira-api-token"
keychain_export_no_account CONFLUENCE_API_TOKEN "jira-api-token"

# Base URLs
keychain_export JIRA_BASE_URL
keychain_export CONFLUENCE_BASE_URL
keychain_export DYNATRACE_NONPROD_BASE_URL
keychain_export DYNATRACE_PROD_BASE_URL
keychain_export XMATTERS_BASE_URL
keychain_export ORACLE_CONNECT_DEV
keychain_export ORACLE_CONNECT_STAGE
keychain_export ORACLE_CONNECT_PROD

# Oracle connect string (from Keychain or mcp.json env — no hardcoded defaults)
export ORACLE_CONNECT_STRING=${ORACLE_CONNECT_STRING:-${ORACLE_CONNECT_DEV}}

# Ensure Node.js trusts macOS Keychain CAs (includes Zscaler root cert)
export NODE_USE_SYSTEM_CA=1

# Fallback: explicit cert bundle if system CA loading isn't sufficient
if [ -z "$NODE_EXTRA_CA_CERTS" ] && [ -f "$HOME/.kiro/custom-ca-certs.pem" ]; then
  export NODE_EXTRA_CA_CERTS="$HOME/.kiro/custom-ca-certs.pem"
fi

exec node "$@"
