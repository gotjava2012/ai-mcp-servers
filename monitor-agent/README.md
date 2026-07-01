# Monitor Agent

Background task monitor that polls external systems for state changes and sends macOS notifications.

## What it monitors

- **GitHub Actions** — workflow pass/fail on specific branches
- **AWS CodePipeline** — stage transitions (approval needed, succeeded, failed)
- **Jira** — story status changes and new comments
- **Confluence** — page edits (version changes)
- **ECS** — service health (running vs desired task count)

## Setup

The agent runs as a macOS LaunchAgent, polling every 3 minutes (configurable).

```bash
# Install
cp com.mcp-tools.monitor-agent.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.mcp-tools.monitor-agent.plist
```

## Usage

```bash
cd ~/Documents/workspace/ai-mcp-servers/monitor-agent

# Add tasks to monitor
node cli.js add github --owner your-org --repo your-repo --branch development
node cli.js add pipeline --pipeline AssessmentIntegrationScorezillaCIPipeline --profile shared
node cli.js add jira --issueKey ENG02-5269
node cli.js add confluence --pageId 149585978
node cli.js add ecs --cluster AssessmentIntegrationCluster --service scorezilla-Blue

# List monitored tasks
node cli.js list

# Remove a task
node cli.js remove <id>

# Clear all tasks
node cli.js clear

# Adjust poll interval (seconds, minimum 10)
node cli.js interval 60      # poll every minute
node cli.js interval 300     # poll every 5 minutes

# Toggle notification sound
node cli.js sound off
node cli.js sound on

# Archive old logs (90 day retention)
node cli.js logs
```

## Notifications

- macOS banner notifications with optional Glass sound
- Set **System Settings → Notifications → Script Editor → Persistent** to keep notifications on screen until dismissed
- Notifications appear when a monitored item changes state or a new workflow run completes
- All events logged to `.monitor.log`

## Restart

After changing settings that require restart (interval):

```bash
launchctl unload ~/Library/LaunchAgents/com.mcp-tools.monitor-agent.plist
launchctl load ~/Library/LaunchAgents/com.mcp-tools.monitor-agent.plist
```

## Stop

```bash
launchctl unload ~/Library/LaunchAgents/com.mcp-tools.monitor-agent.plist
```
