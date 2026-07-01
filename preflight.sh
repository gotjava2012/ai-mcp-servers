#!/bin/bash
# preflight.sh — Auto-diagnose and fix MCP server issues before startup
# Run automatically by the gateway, or manually: ./preflight.sh

set -a
source "$HOME/.zshrc" 2>/dev/null
set +a

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
FIXES=0
ERRORS=0

green() { echo -e "\033[32m✓ $1\033[0m"; }
yellow() { echo -e "\033[33m⚠ $1\033[0m"; }
red() { echo -e "\033[31m✗ $1\033[0m"; }
fix() { echo -e "\033[36m  → Auto-fix: $1\033[0m"; FIXES=$((FIXES + 1)); }

echo "=== MCP Servers Preflight Check ==="
echo ""

# --- 1. Node version ---
NODE_VER=$(node -v 2>/dev/null | sed 's/v//' | cut -d. -f1)
if [[ -z "$NODE_VER" ]]; then
  red "Node.js not found"
  ERRORS=$((ERRORS + 1))
elif [[ "$NODE_VER" -lt 20 ]]; then
  red "Node $NODE_VER found, need 20+"
  ERRORS=$((ERRORS + 1))
else
  green "Node $(node -v)"
fi

# --- 2. Check node_modules for each server ---
echo ""
echo "--- Dependencies ---"
for pkg in "$REPO_DIR"/*/package.json; do
  dir="$(dirname "$pkg")"
  name="$(basename "$dir")"
  if [[ ! -d "$dir/node_modules" ]]; then
    yellow "$name: missing node_modules"
    fix "npm install for $name"
    (cd "$dir" && npm install --silent 2>/dev/null)
    if [[ -d "$dir/node_modules" ]]; then
      green "$name: installed"
    else
      red "$name: install failed"
      ERRORS=$((ERRORS + 1))
    fi
  else
    green "$name"
  fi
done

# --- 3. Gateway build ---
echo ""
echo "--- Gateway ---"
if [[ ! -f "$REPO_DIR/gateway/dist/gateway.js" ]]; then
  yellow "Gateway not built"
  fix "building gateway"
  (cd "$REPO_DIR/gateway" && npm run build --silent 2>/dev/null)
  if [[ -f "$REPO_DIR/gateway/dist/gateway.js" ]]; then
    green "Gateway built"
  else
    red "Gateway build failed"
    ERRORS=$((ERRORS + 1))
  fi
else
  green "Gateway built"
fi

# --- 4. mcp-launch.sh permissions ---
echo ""
echo "--- Permissions ---"
if [[ ! -x "$REPO_DIR/mcp-launch.sh" ]]; then
  yellow "mcp-launch.sh not executable"
  fix "chmod +x mcp-launch.sh"
  chmod +x "$REPO_DIR/mcp-launch.sh"
  green "mcp-launch.sh fixed"
else
  green "mcp-launch.sh executable"
fi
if [[ -f "$REPO_DIR/auto-update.sh" && ! -x "$REPO_DIR/auto-update.sh" ]]; then
  fix "chmod +x auto-update.sh"
  chmod +x "$REPO_DIR/auto-update.sh"
fi

# --- 5. Credentials ---
echo ""
echo "--- Credentials ---"
check_env() {
  local var="$1"
  local server="$2"
  if [[ -n "${!var}" ]]; then
    green "$server ($var)"
  else
    yellow "$server: $var not set — server will skip"
  fi
}

check_env "JIRA_API_TOKEN" "jira"
check_env "GITHUB_TOKEN" "git"
check_env "DYNATRACE_NONPROD_API_TOKEN" "dynatrace"
check_env "CONFLUENCE_API_TOKEN" "confluence"
check_env "POSTMAN_API_KEY" "postman"
check_env "OCTOPUS_API_KEY" "octopus"
check_env "PRISMA_TOKEN" "prisma"

# Check keychain-stored secrets
for secret in "veracode-api-id" "veracode-api-secret" "SNOW_USERNAME" "SNOW_PASSWORD"; do
  val=$(security find-generic-password -a "$USER" -s "$secret" -w 2>/dev/null)
  if [[ -n "$val" ]]; then
    green "keychain: $secret"
  else
    yellow "keychain: $secret not found — related server may not work"
  fi
done

# --- 6. Kiro MCP config ---
echo ""
echo "--- Kiro Config ---"
MCP_CONFIG="$HOME/.kiro/settings/mcp.json"
if [[ ! -f "$MCP_CONFIG" ]]; then
  yellow "mcp.json not found"
  fix "generating mcp.json"
  mkdir -p "$(dirname "$MCP_CONFIG")"
  cat > "$MCP_CONFIG" <<EOF
{
  "mcpServers": {
    "ai-mcp-gateway": {
      "command": "node",
      "args": ["$REPO_DIR/gateway/dist/gateway.js", "$REPO_DIR/mcp-gateway.json"],
      "cwd": "$REPO_DIR"
    }
  }
}
EOF
  green "mcp.json created"
elif ! grep -q "gateway" "$MCP_CONFIG" 2>/dev/null; then
  yellow "mcp.json exists but no gateway entry"
  red "  Manual fix needed — add gateway to $MCP_CONFIG"
  ERRORS=$((ERRORS + 1))
else
  green "mcp.json has gateway configured"
fi

# --- 7. Steering files ---
echo ""
echo "--- Steering ---"
STEERING_DIR="$HOME/.kiro/steering"
if [[ ! -d "$STEERING_DIR" ]]; then
  fix "creating steering directory"
  mkdir -p "$STEERING_DIR"
fi
if [[ -d "$REPO_DIR/steering" ]]; then
  for file in "$REPO_DIR"/steering/*.md; do
    name="$(basename "$file")"
    if [[ ! -f "$STEERING_DIR/$name" ]]; then
      fix "installing $name"
      cp "$file" "$STEERING_DIR/$name"
    fi
  done
fi
count=$(ls "$STEERING_DIR"/*.md 2>/dev/null | wc -l | tr -d ' ')
green "$count steering files active"

# --- 8. Profile agent ---
echo ""
echo "--- Profile Agent ---"
if launchctl list 2>/dev/null | grep -q "profile-agent"; then
  green "profile-agent running"
else
  yellow "profile-agent not loaded"
  PLIST="$HOME/Library/LaunchAgents/com.ai-mcp-servers.profile-agent.plist"
  if [[ -f "$PLIST" ]]; then
    fix "loading profile-agent"
    launchctl load "$PLIST" 2>/dev/null
    green "profile-agent loaded"
  else
    fix "creating and loading profile-agent plist"
    NODE_PATH="$(which node)"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.ai-mcp-servers.profile-agent</string>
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
    mkdir -p "$HOME/.ai-mcp-servers"
    launchctl load "$PLIST" 2>/dev/null
    green "profile-agent installed and loaded"
  fi
fi

# --- Summary ---
echo ""
echo "==========================="
if [[ $ERRORS -eq 0 ]]; then
  green "All checks passed. $FIXES auto-fixes applied."
else
  red "$ERRORS issue(s) need manual attention. $FIXES auto-fixes applied."
fi
echo ""
