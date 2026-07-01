#!/bin/bash
# Launcher for mcp-atlassian that sources credentials from keychain
set -a
source "$HOME/.zshrc" 2>/dev/null
set +a

# Tell uv/uvx to use system native TLS (trusts Zscaler via macOS Keychain)
# This MUST be set before uvx runs, or package download from PyPI fails
export UV_NATIVE_TLS=1

# Set SSL cert bundle if available (required for Zscaler environments)
CERT_BUNDLE="$HOME/.kiro/custom-ca-certs.pem"
if [ -f "$CERT_BUNDLE" ]; then
  export UV_SSL_CERT_FILE="$CERT_BUNDLE"
  export SSL_CERT_FILE="$CERT_BUNDLE"
  export REQUESTS_CA_BUNDLE="$CERT_BUNDLE"
else
  echo "WARNING: Certificate bundle not found at $CERT_BUNDLE" >&2
  echo "TLS connections may fail behind Zscaler. To fix, run:" >&2
  echo "  security find-certificate -a -p /System/Library/Keychains/SystemRootCertificates.keychain /Library/Keychains/System.keychain > $CERT_BUNDLE" >&2
fi
export NODE_USE_SYSTEM_CA=1

# Set the tokens - same Atlassian API token works for both Jira and Confluence
# Read into local vars first, then export (avoids exposing in subshell ps output)
_token=$(security find-generic-password -a "$USER" -s "JIRA_API_TOKEN" -w 2>/dev/null)
if [ -n "$_token" ]; then
  export CONFLUENCE_API_TOKEN="$_token"
  export JIRA_API_TOKEN="$_token"
fi
unset _token

exec "$HOME/.local/bin/uvx" mcp-atlassian
