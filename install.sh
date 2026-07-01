#!/bin/bash
set -e

# --- install.sh: One-command setup for ai-mcp-servers ---

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
PLIST_LABEL="com.mcp-tools.mcp-servers-autoupdate"
MCP_CONFIG="$HOME/.kiro/settings/mcp.json"

echo "=== ai-mcp-servers installer ==="

# 1. OS check
if [[ "$(uname)" != "Darwin" ]]; then
  echo "❌ This installer only supports macOS. Exiting."
  exit 1
fi
echo "✓ macOS detected"

# 2. Node check
if ! command -v node &>/dev/null; then
  echo "❌ Node.js not found. Install Node 20+ first."
  exit 1
fi
NODE_VER=$(node -v | sed 's/v//' | cut -d. -f1)
if [[ "$NODE_VER" -lt 20 ]]; then
  echo "❌ Node 20+ required (found v$NODE_VER). Please upgrade."
  exit 1
fi
echo "✓ Node $(node -v)"

# 3. Install npm dependencies for all server directories
echo ""
echo "--- Installing dependencies ---"
for pkg in "$REPO_DIR"/*/package.json; do
  dir="$(dirname "$pkg")"
  name="$(basename "$dir")"
  echo "  → $name"
  (cd "$dir" && npm install --silent 2>/dev/null) || echo "    ⚠ npm install failed for $name"
done

# 4. Build gateway TypeScript
echo ""
echo "--- Building gateway ---"
(cd "$REPO_DIR/gateway" && npm run build --silent)
echo "✓ Gateway built"

# 5. Credential check
echo ""
echo "--- Credential Report ---"
REQUIRED_VARS=(
  "JIRA_BASE_URL"
  "JIRA_EMAIL"
  "JIRA_API_TOKEN"
  "DYNATRACE_BASE_URL"
  "DYNATRACE_API_TOKEN"
  "VERACODE_API_ID"
  "VERACODE_API_KEY"
  "XMATTERS_BASE_URL"
  "XMATTERS_API_KEY"
  "CONFLUENCE_BASE_URL"
  "CONFLUENCE_EMAIL"
  "CONFLUENCE_API_TOKEN"
  "POSTMAN_API_KEY"
  "GIT_MCP_REPOS_DIR"
  "ORACLE_CONNECTION_STRING"
  "ORACLE_USER"
  "ORACLE_PASSWORD"
  "OCTOPUS_SERVER_URL"
  "OCTOPUS_API_KEY"
)

MISSING=0
for var in "${REQUIRED_VARS[@]}"; do
  if [[ -z "${!var}" ]]; then
    echo "  ✗ $var — NOT SET"
    MISSING=$((MISSING + 1))
  else
    echo "  ✓ $var"
  fi
done

if [[ $MISSING -gt 0 ]]; then
  echo ""
  echo "⚠ $MISSING credential(s) missing. Servers needing them will fail to connect."
  echo "  Set them in your shell profile (~/.zshrc) or .env files."
fi

# 6. Migrate old per-server mcp.json to gateway config
if [[ -f "$MCP_CONFIG" ]]; then
  # Detect old config: has individual server entries but no gateway
  if grep -q "jira-server\|dynatrace-mcp-server\|git-mcp-server\|xmatters-mcp-server" "$MCP_CONFIG" 2>/dev/null && \
     ! grep -q "mcp-gateway\|ai-mcp-gateway" "$MCP_CONFIG" 2>/dev/null; then
    echo ""
    echo "--- Migrating old config to gateway ---"
    BACKUP="$MCP_CONFIG.backup.$(date +%Y%m%d%H%M%S)"
    cp "$MCP_CONFIG" "$BACKUP"
    echo "  ✓ Backed up old config to $BACKUP"

    # Extract env vars from old config entries and merge them
    ENV_BLOCK=""
    if command -v jq &>/dev/null; then
      # Use jq to extract all env vars from old server entries
      ENV_BLOCK=$(jq -r '
        [.mcpServers // . | to_entries[].value.env // {} | to_entries[]] |
        unique_by(.key) |
        from_entries // {}
      ' "$MCP_CONFIG" 2>/dev/null || echo "{}")
    fi

    # Write new gateway-only config
    cat > "$MCP_CONFIG" <<EOF
{
  "mcpServers": {
    "ai-mcp-gateway": {
      "command": "bash",
      "args": ["$REPO_DIR/mcp-launch.sh", "$REPO_DIR/gateway/dist/gateway.js", "$REPO_DIR/mcp-gateway.json"]
    }
  }
}
EOF
    echo "  ✓ Migrated to gateway config"
    echo "  ℹ Old config saved at: $BACKUP"
    echo "  ℹ Review autoApprove list and add custom env vars if needed"
  fi
fi

# 7. Generate mcp.json config if not present
if [[ ! -f "$MCP_CONFIG" ]]; then
  echo ""
  echo "--- Generating $MCP_CONFIG ---"
  mkdir -p "$(dirname "$MCP_CONFIG")"
  cat > "$MCP_CONFIG" <<EOF
{
  "mcpServers": {
    "ai-mcp-gateway": {
      "command": "bash",
      "args": ["$REPO_DIR/mcp-launch.sh", "$REPO_DIR/gateway/dist/gateway.js", "$REPO_DIR/mcp-gateway.json"]
    }
  }
}
EOF
  echo "✓ Created $MCP_CONFIG"
else
  echo ""
  echo "✓ $MCP_CONFIG already exists (skipped)"
fi

# 8. Install steering files only if user has none
STEERING_DIR="$HOME/.kiro/steering"
if [[ -d "$REPO_DIR/steering" ]]; then
  echo ""
  echo "--- Steering files ---"
  if [[ -d "$STEERING_DIR" ]] && ls "$STEERING_DIR"/*.md &>/dev/null; then
    echo "  ✓ User already has steering files configured (not modifying)"
  else
    mkdir -p "$STEERING_DIR"
    for file in "$REPO_DIR"/steering/*.md; do
      name="$(basename "$file")"
      cp "$file" "$STEERING_DIR/$name"
      echo "  ✓ Installed $name"
    done
    echo "  ℹ Customize these at: $STEERING_DIR/"
  fi
fi

# 9. Setup profile-agent launchd plist
PROFILE_LABEL="com.ai-mcp-servers.profile-agent"
PROFILE_PLIST="$HOME/Library/LaunchAgents/${PROFILE_LABEL}.plist"
if ! launchctl list 2>/dev/null | grep -q "$PROFILE_LABEL"; then
  echo ""
  echo "--- Setting up profile-agent launchd agent ---"
  mkdir -p "$HOME/Library/LaunchAgents"
  mkdir -p "$HOME/.ai-mcp-servers"
  NODE_PATH="$(which node)"
  cat > "$PROFILE_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${PROFILE_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${NODE_PATH}</string>
        <string>${REPO_DIR}/profile-agent/analyze.js</string>
    </array>
    <key>StartInterval</key>
    <integer>60</integer>
    <key>StandardOutPath</key>
    <string>${HOME}/.ai-mcp-servers/profile-agent.log</string>
    <key>StandardErrorPath</key>
    <string>${HOME}/.ai-mcp-servers/profile-agent.log</string>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>
EOF
  launchctl load "$PROFILE_PLIST" 2>/dev/null || true
  echo "✓ Profile-agent loaded (learns from your sessions, updates steering files)"
else
  echo ""
  echo "✓ Profile-agent already loaded (skipped)"
fi

# 10. Setup auto-update launchd plist
PLIST_FILE="$HOME/Library/LaunchAgents/${PLIST_LABEL}.plist"
if ! launchctl list 2>/dev/null | grep -q "$PLIST_LABEL"; then
  echo ""
  echo "--- Setting up auto-update launchd agent ---"
  mkdir -p "$HOME/Library/LaunchAgents"
  sed "s|/path/to/ai-mcp-servers|$REPO_DIR|g" "$REPO_DIR/auto-update.plist" > "$PLIST_FILE"
  launchctl load "$PLIST_FILE" 2>/dev/null || true
  echo "✓ Auto-update agent loaded"
else
  echo ""
  echo "✓ Auto-update agent already loaded (skipped)"
fi

echo ""
echo "=== Installation complete ==="
echo "Run: node $REPO_DIR/gateway/dist/gateway.js"
