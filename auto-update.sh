#!/bin/bash
# Auto-update ai-mcp-servers with user prompt and rollback on failure
# Runs via launchd every 6 hours (or nightly if user declines)

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_FILE="$REPO_DIR/.update.log"
PLIST_LABEL="com.mcp-tools.mcp-servers-autoupdate"
PLIST_PATH="$HOME/Library/LaunchAgents/${PLIST_LABEL}.plist"
NIGHTLY_PLIST_PATH="$HOME/Library/LaunchAgents/${PLIST_LABEL}-nightly.plist"

cd "$REPO_DIR" || exit 1

# Fetch latest from remote
git fetch origin main --quiet 2>>"$LOG_FILE"

LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse origin/main)

if [ "$LOCAL" = "$REMOTE" ]; then
  echo "$(date): Up to date" >> "$LOG_FILE"
  exit 0
fi

# Check if this version was already skipped (and not expired)
SKIP_FILE="$REPO_DIR/.skipped-version"
if [ -f "$SKIP_FILE" ]; then
  SKIPPED_SHA=$(sed -n '1p' "$SKIP_FILE")
  SKIPPED_UNTIL=$(sed -n '2p' "$SKIP_FILE")
  NOW=$(date +%s)
  if [ "$SKIPPED_SHA" = "$REMOTE" ] && [ "$NOW" -lt "$SKIPPED_UNTIL" ] 2>/dev/null; then
    echo "$(date): Version $REMOTE skipped until $(date -r "$SKIPPED_UNTIL")" >> "$LOG_FILE"
    exit 0
  fi
fi

# Get the commit messages for what's new
CHANGES=$(git log --oneline "$LOCAL".."$REMOTE" | head -5)

# Prompt user with macOS dialog
RESPONSE=$(osascript -e "
  set theResult to display dialog \"MCP Servers Update Available\" & return & return & \"New changes:\" & return & \"$CHANGES\" & return & return & \"Update now?\" buttons {\"Skip 30 Days\", \"Skip\", \"Update\"} default button \"Update\" with title \"MCP Servers\" giving up after 120
  return button returned of theResult
" 2>/dev/null)

# If dialog timed out or was dismissed, treat as Skip
if [ -z "$RESPONSE" ]; then
  RESPONSE="Skip"
fi

if [ "$RESPONSE" = "Skip 30 Days" ]; then
  EXPIRES=$(( $(date +%s) + 2592000 ))
  printf '%s\n%s\n' "$REMOTE" "$EXPIRES" > "$SKIP_FILE"
  echo "$(date): User skipped version $REMOTE for 30 days" >> "$LOG_FILE"
  exit 0
fi

if [ "$RESPONSE" = "Skip" ]; then
  echo "$(date): User declined update ($LOCAL -> $REMOTE)" >> "$LOG_FILE"

  # Unload the regular check
  launchctl unload "$PLIST_PATH" 2>/dev/null

  # Create a nightly plist to check again tomorrow
  cat > "$NIGHTLY_PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${PLIST_LABEL}-nightly</string>
    <key>ProgramArguments</key>
    <array>
        <string>${REPO_DIR}/auto-update.sh</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>8</integer>
        <key>Minute</key>
        <integer>0</integer>
    </dict>
    <key>StandardErrorPath</key>
    <string>/tmp/mcp-autoupdate-err.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    </dict>
</dict>
</plist>
EOF

  launchctl load "$NIGHTLY_PLIST_PATH" 2>/dev/null
  echo "$(date): Switched to nightly check at 8:00 AM" >> "$LOG_FILE"
  exit 0
fi

# User chose Update
echo "$(date): Updating $LOCAL -> $REMOTE" >> "$LOG_FILE"

# Remove nightly plist if it exists (back to regular schedule)
if [ -f "$NIGHTLY_PLIST_PATH" ]; then
  launchctl unload "$NIGHTLY_PLIST_PATH" 2>/dev/null
  rm -f "$NIGHTLY_PLIST_PATH"
fi

# Reload regular schedule
launchctl load "$PLIST_PATH" 2>/dev/null

# Pull changes
if ! git pull origin main --quiet 2>>"$LOG_FILE"; then
  echo "$(date): ERROR - git pull failed, staying on $LOCAL" >> "$LOG_FILE"
  git reset --hard "$LOCAL" 2>>"$LOG_FILE"
  osascript -e 'display notification "Git pull failed. Staying on current version." with title "MCP Servers Update Failed"' 2>/dev/null
  exit 1
fi

# Track if anything fails
FAILED=0

# Reinstall any servers with changed package.json
for dir in */; do
  if [ -f "$dir/package.json" ] && git diff "$LOCAL" "$REMOTE" --name-only | grep -q "^$dir"; then
    echo "$(date): Installing $dir" >> "$LOG_FILE"
    if ! (cd "$dir" && npm install --quiet 2>>"$LOG_FILE"); then
      echo "$(date): ERROR - npm install failed in $dir" >> "$LOG_FILE"
      FAILED=1
    fi
  fi
done

# Rebuild gateway if changed
if git diff "$LOCAL" "$REMOTE" --name-only | grep -q "^gateway/"; then
  echo "$(date): Rebuilding gateway" >> "$LOG_FILE"
  if ! (cd gateway && npm run build 2>>"$LOG_FILE"); then
    echo "$(date): ERROR - gateway build failed" >> "$LOG_FILE"
    FAILED=1
  fi
fi

# Run smoke tests to verify servers still work
if [ "$FAILED" -eq 0 ]; then
  echo "$(date): Running smoke tests" >> "$LOG_FILE"
  if ! (cd gateway && npx tsx test/smoke.ts 2>>"$LOG_FILE"); then
    echo "$(date): ERROR - smoke tests failed after update" >> "$LOG_FILE"
    FAILED=1
  else
    echo "$(date): Smoke tests passed" >> "$LOG_FILE"
  fi
fi

# Rollback if anything failed
if [ "$FAILED" -eq 1 ]; then
  echo "$(date): ROLLING BACK to $LOCAL" >> "$LOG_FILE"
  git reset --hard "$LOCAL" 2>>"$LOG_FILE"

  for dir in */; do
    if [ -f "$dir/package.json" ] && git diff "$LOCAL" "$REMOTE" --name-only | grep -q "^$dir"; then
      (cd "$dir" && npm install --quiet 2>>"$LOG_FILE")
    fi
  done

  if [ -d "gateway" ]; then
    (cd gateway && npm run build 2>>"$LOG_FILE")
  fi

  echo "$(date): Rollback complete, running on $LOCAL" >> "$LOG_FILE"
  osascript -e 'display notification "Update failed and was rolled back. Previous version restored." with title "MCP Servers Update Failed"' 2>/dev/null
  exit 1
fi

echo "$(date): Update complete, now on $(git rev-parse HEAD)" >> "$LOG_FILE"
osascript -e 'display notification "MCP Servers updated successfully." with title "MCP Servers"' 2>/dev/null
