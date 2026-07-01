#!/bin/bash
# SkillSpector scan wrapper for ai-mcp-servers
# Usage: skillspector-scan.sh <target> [--format json]
~/.skillspector-venv/bin/skillspector scan "$@"
