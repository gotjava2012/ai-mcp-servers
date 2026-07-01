#!/bin/bash
# Listens for push notifications from ntfy.sh and triggers the update prompt
# Runs as a background launchd service

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_FILE="$REPO_DIR/.update.log"
TOPIC_FILE="$REPO_DIR/.ntfy-topic"

# Read the topic (set during setup)
if [ ! -f "$TOPIC_FILE" ]; then
  echo "$(date): ERROR - .ntfy-topic file not found. Run: echo 'your-topic-suffix' > .ntfy-topic" >> "$LOG_FILE"
  exit 1
fi

TOPIC="sly-mcp-servers-$(cat "$TOPIC_FILE")"

echo "$(date): Listener started, subscribing to ntfy.sh/$TOPIC" >> "$LOG_FILE"

# Subscribe to ntfy via streaming HTTP (long-poll)
# This blocks and emits one JSON line per message
curl -s "https://ntfy.sh/$TOPIC/json" | while read -r line; do
  MESSAGE=$(echo "$line" | grep -o '"message":"[^"]*"' | cut -d'"' -f4)

  if [ -z "$MESSAGE" ]; then
    continue
  fi

  echo "$(date): Received notification: $MESSAGE" >> "$LOG_FILE"

  # Trigger the update script
  "$REPO_DIR/auto-update.sh"
done

echo "$(date): Listener disconnected, will restart via launchd" >> "$LOG_FILE"
