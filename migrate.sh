#!/bin/bash
# migrate.sh — Auto-detect version and upgrade to latest
# Supports: v2.x → v3.x (full restructure) and v3.x → v3.y (incremental)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKUP_DIR="$HOME/.ai-mcp-servers-backup-$(date +%Y%m%d%H%M%S)"
LOG="$REPO_DIR/.migrate.log"

log() { echo "[migrate] $1" | tee -a "$LOG"; }
err() { echo "[migrate] ❌ $1" | tee -a "$LOG"; }

# --- Detect current version ---
detect_version() {
  if [ -d "$REPO_DIR/packages/sdk" ]; then
    echo "v3"
  elif [ -f "$REPO_DIR/gateway/src/gateway.ts" ]; then
    echo "v2"
  else
    echo "v1"
  fi
}

# --- Backup current state ---
backup() {
  log "Backing up to $BACKUP_DIR"
  mkdir -p "$BACKUP_DIR"
  cp -r "$REPO_DIR/mcp-gateway.json" "$BACKUP_DIR/" 2>/dev/null || true
  cp -r "$REPO_DIR/gateway/dist" "$BACKUP_DIR/gateway-dist" 2>/dev/null || true
  cp -r "$REPO_DIR/mcp-launch.sh" "$BACKUP_DIR/" 2>/dev/null || true
  # Save current HEAD for rollback
  git -C "$REPO_DIR" rev-parse HEAD > "$BACKUP_DIR/.git-head"
  log "Backup complete"
}

# --- Rollback on failure ---
rollback() {
  err "Migration failed — rolling back"
  if [ -f "$BACKUP_DIR/.git-head" ]; then
    local prev_head
    prev_head=$(cat "$BACKUP_DIR/.git-head")
    git -C "$REPO_DIR" reset --hard "$prev_head"
    # Restore gateway dist
    if [ -d "$BACKUP_DIR/gateway-dist" ]; then
      cp -r "$BACKUP_DIR/gateway-dist" "$REPO_DIR/gateway/dist"
    fi
    log "Rolled back to $(echo "$prev_head" | cut -c1-8)"
  fi
  osascript -e 'display notification "Migration failed — rolled back to previous version" with title "MCP Servers"' 2>/dev/null || true
  exit 1
}

trap rollback ERR

# --- v2 → v3 migration ---
migrate_v2_to_v3() {
  log "Migrating v2 → v3 (TypeScript SDK restructure)"

  # Pull latest
  log "Pulling latest from main..."
  git -C "$REPO_DIR" fetch origin main
  git -C "$REPO_DIR" checkout main
  git -C "$REPO_DIR" pull origin main

  # Check if packages/ exists now (v3 code is on main)
  if [ ! -d "$REPO_DIR/packages/sdk" ]; then
    err "v3 code not found on main branch yet"
    return 1
  fi

  # Install SDK
  log "Installing SDK..."
  cd "$REPO_DIR/packages/sdk" && npm install && npm run build

  # Install each server package
  for dir in "$REPO_DIR"/packages/*/; do
    if [ -f "$dir/package.json" ] && [ "$dir" != "$REPO_DIR/packages/sdk/" ]; then
      log "Installing $(basename "$dir")..."
      cd "$dir" && npm install && npm run build
    fi
  done

  # Keep old servers working (compatibility shims)
  log "Creating compatibility shims..."
  for old_dir in "$REPO_DIR"/*/index.js; do
    local server_name
    server_name=$(basename "$(dirname "$old_dir")")
    local new_path="$REPO_DIR/packages/$server_name/dist/index.js"
    if [ -f "$new_path" ] && [ "$server_name" != "gateway" ]; then
      # Old index.js becomes a shim that forwards to new location
      cat > "$(dirname "$old_dir")/index.js.bak" << EOF2
// Compatibility shim — redirects to packages/$server_name/dist/index.js
import("$new_path");
EOF2
      log "  Shim: $server_name/index.js → packages/$server_name/dist/index.js"
    fi
  done

  # Rebuild gateway
  log "Rebuilding gateway..."
  cd "$REPO_DIR/gateway" && npm install && npm run build

  # Run diagnostic
  log "Running diagnostics..."
  cd "$REPO_DIR" && node diagnose.js --fix --quiet || true

  log "✅ Migration v2 → v3 complete"
}

# --- v3.x → v3.y incremental update ---
migrate_v3_incremental() {
  log "Incremental update (v3.x → latest)"

  # Pull latest
  git -C "$REPO_DIR" fetch origin main
  local LOCAL_HEAD REMOTE_HEAD
  LOCAL_HEAD=$(git -C "$REPO_DIR" rev-parse HEAD)
  REMOTE_HEAD=$(git -C "$REPO_DIR" rev-parse origin/main)

  if [ "$LOCAL_HEAD" = "$REMOTE_HEAD" ]; then
    log "Already up to date"
    return 0
  fi

  # Get changed files
  local CHANGED
  CHANGED=$(git -C "$REPO_DIR" diff --name-only "$LOCAL_HEAD" "$REMOTE_HEAD")

  git -C "$REPO_DIR" pull origin main

  # Rebuild SDK if changed
  if echo "$CHANGED" | grep -q "packages/sdk/"; then
    log "SDK changed — rebuilding..."
    cd "$REPO_DIR/packages/sdk" && npm install && npm run build
  fi

  # Rebuild changed server packages
  for dir in "$REPO_DIR"/packages/*/; do
    local pkg_name
    pkg_name=$(basename "$dir")
    if [ "$pkg_name" = "sdk" ]; then continue; fi
    if echo "$CHANGED" | grep -q "packages/$pkg_name/"; then
      log "Rebuilding $pkg_name..."
      cd "$dir" && npm install && npm run build
    fi
  done

  # Rebuild gateway if changed
  if echo "$CHANGED" | grep -q "gateway/"; then
    log "Gateway changed — rebuilding..."
    cd "$REPO_DIR/gateway" && npm install && npm run build
  fi

  log "✅ Incremental update complete ($(echo "$CHANGED" | wc -l | tr -d ' ') files changed)"
}

# --- Main ---
main() {
  log "Starting migration at $(date)"
  log "Repo: $REPO_DIR"

  local CURRENT_VERSION
  CURRENT_VERSION=$(detect_version)
  log "Detected version: $CURRENT_VERSION"

  backup

  case "$CURRENT_VERSION" in
    v1|v2)
      migrate_v2_to_v3
      ;;
    v3)
      migrate_v3_incremental
      ;;
    *)
      err "Unknown version: $CURRENT_VERSION"
      exit 1
      ;;
  esac

  # Notify success
  osascript -e 'display notification "MCP Servers updated successfully" with title "MCP Servers"' 2>/dev/null || true
  log "Migration complete at $(date)"
}

main "$@"
