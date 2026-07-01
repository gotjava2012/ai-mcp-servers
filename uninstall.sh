#!/bin/bash
# Clean Uninstall — removes ALL persisted state from ai-mcp-servers
# This prevents orphaned configs/caches from breaking future installs.
#
# Usage: ./uninstall.sh [--keep-keychain] [--dry-run]

set -euo pipefail

KEEP_KEYCHAIN=false
DRY_RUN=false

for arg in "$@"; do
  case $arg in
    --keep-keychain) KEEP_KEYCHAIN=true ;;
    --dry-run) DRY_RUN=true ;;
  esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

info() { echo -e "${GREEN}✓${NC} $1"; }
warn() { echo -e "${YELLOW}⚠${NC} $1"; }
action() {
  if [ "$DRY_RUN" = true ]; then
    echo -e "  ${YELLOW}[dry-run]${NC} would: $1"
  else
    echo -e "  $1"
  fi
}

run() {
  if [ "$DRY_RUN" = false ]; then
    eval "$1" 2>/dev/null || true
  fi
}

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║   ai-mcp-servers — Clean Uninstall      ║"
echo "╚══════════════════════════════════════════╝"
echo ""

if [ "$DRY_RUN" = true ]; then
  warn "DRY RUN — no changes will be made"
  echo ""
fi

# 1. Stop and remove LaunchAgents
echo "── LaunchAgents ──"
AGENTS=(
  "com.ai-mcp-servers.auto-update"
  "com.ai-mcp-servers.profile-agent"
  "com.mcp-tools.monitor-agent"
)
for agent in "${AGENTS[@]}"; do
  plist="$HOME/Library/LaunchAgents/${agent}.plist"
  if [ -f "$plist" ]; then
    action "Unload + remove $agent"
    run "launchctl unload '$plist'"
    run "rm -f '$plist'"
  fi
done
info "LaunchAgents cleaned"

# 2. Remove runtime state directory
echo ""
echo "── Runtime State (~/.ai-mcp-servers/) ──"
if [ -d "$HOME/.ai-mcp-servers" ]; then
  action "Remove ~/.ai-mcp-servers/ (audit logs, intelligence, state, backups)"
  run "rm -rf '$HOME/.ai-mcp-servers'"
  info "Runtime state removed"
else
  info "Already clean"
fi

# 3. Remove steering files (user-generated, personal)
echo ""
echo "── Steering Files (~/.kiro/steering/) ──"
if [ -d "$HOME/.kiro/steering" ]; then
  action "Remove user-profile.md, auto-learned-rules.md"
  run "rm -f '$HOME/.kiro/steering/user-profile.md'"
  run "rm -f '$HOME/.kiro/steering/auto-learned-rules.md'"
  info "Steering files removed"
else
  info "Already clean"
fi

# 4. Remove MCP auth cache
echo ""
echo "── MCP Auth Cache (~/.mcp-auth/) ──"
if [ -d "$HOME/.mcp-auth" ]; then
  action "Remove ~/.mcp-auth/"
  run "rm -rf '$HOME/.mcp-auth'"
  info "Auth cache removed"
else
  info "Already clean"
fi

# 5. Remove npx cache (octopus-deploy server)
echo ""
echo "── NPX Cache ──"
if [ -d "$HOME/.npm/_npx" ]; then
  action "Remove ~/.npm/_npx/ (cached npx packages)"
  run "rm -rf '$HOME/.npm/_npx'"
  info "NPX cache removed"
else
  info "Already clean"
fi

# 6. Remove build artifacts
echo ""
echo "── Build Artifacts ──"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -d "$SCRIPT_DIR/gateway/dist" ] || [ -d "$SCRIPT_DIR/node_modules" ]; then
  action "Remove dist/ and node_modules/ across workspaces"
  run "rm -rf '$SCRIPT_DIR/gateway/dist'"
  run "rm -rf '$SCRIPT_DIR/packages/*/dist'"
  run "rm -rf '$SCRIPT_DIR/node_modules'"
  run "rm -rf '$SCRIPT_DIR/packages/*/node_modules'"
  run "rm -rf '$SCRIPT_DIR/gateway/node_modules'"
  info "Build artifacts removed"
else
  info "Already clean"
fi

# 7. Keychain entries (optional — kept by default)
echo ""
echo "── macOS Keychain ──"
KEYCHAIN_SERVICES=(
  "jira-api-token" "JIRA_API_TOKEN" "JIRA_BASE_URL" "JIRA_EMAIL"
  "CONFLUENCE_EMAIL" "CONFLUENCE_BASE_URL" "confluence-api-token"
  "GITHUB_TOKEN"
  "DYNATRACE_API_TOKEN" "DYNATRACE_NONPROD_API_TOKEN" "DYNATRACE_PROD_API_TOKEN"
  "DYNATRACE_NONPROD_BASE_URL" "DYNATRACE_PROD_BASE_URL"
  "DYNATRACE_OAUTH_CLIENT_ID" "DYNATRACE_OAUTH_CLIENT_SECRET" "DYNATRACE_GXE_API_TOKEN"
  "VERACODE_API_ID" "VERACODE_API_KEY" "veracode-api-id" "veracode-api-key" "veracode-api-secret" "veracode-configuration"
  "POSTMAN_API_KEY"
  "OCTOPUS_API_KEY" "OCTOPUS_SERVER_URL" "octopus-api-key"
  "XMATTERS_API_KEY" "XMATTERS_API_SECRET" "XMATTERS_BASE_URL"
  "SNOW_INSTANCE_URL" "SNOW_USERNAME" "SNOW_PASSWORD"
  "ORACLE_USER" "ORACLE_PASSWORD" "ORACLE_CONNECT_DEV" "ORACLE_CONNECT_STAGE" "ORACLE_CONNECT_PROD"
  "ORACLE_DEV_ACC_USER" "ORACLE_DEV_ACC_PASSWORD" "ORACLE_DEV_HOST" "ORACLE_DEV_PORT" "ORACLE_DEV_SERVICE"
  "ORACLE_PROD_HOST" "ORACLE_PROD_SERVICE" "ORACLE_PROD_USER" "ORACLE_PROD_PASSWORD"
  "ORACLE_QA_HOST" "ORACLE_QA_SERVICE" "ORACLE_SIT_USER" "ORACLE_SIT_PASSWORD"
)

if [ "$KEEP_KEYCHAIN" = true ]; then
  warn "Keeping keychain entries (--keep-keychain). Credentials will persist for next install."
else
  action "Remove ${#KEYCHAIN_SERVICES[@]} keychain entries"
  for svc in "${KEYCHAIN_SERVICES[@]}"; do
    run "security delete-generic-password -s '$svc' 2>/dev/null"
  done
  info "Keychain entries removed"
fi

# Summary
echo ""
echo "════════════════════════════════════════════"
if [ "$DRY_RUN" = true ]; then
  echo -e "${YELLOW}Dry run complete. Run without --dry-run to execute.${NC}"
else
  echo -e "${GREEN}Uninstall complete.${NC} All persisted state removed."
  echo ""
  echo "To reinstall: git clone && npm run setup"
  if [ "$KEEP_KEYCHAIN" = true ]; then
    echo "Note: Keychain credentials were preserved."
  fi
fi
echo ""
