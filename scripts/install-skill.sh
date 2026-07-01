#!/bin/bash
# Pre-install security scan for AI agent skills
# Usage: install-skill.sh <git-repo-or-path> [--force]
#
# Scans skills with SkillSpector before installing to ~/.kiro/steering/skills/
# Blocks installation if risk score > 40 unless --force is passed.

set -euo pipefail

SKILLS_DIR="$HOME/.kiro/steering/skills"
SCANNER="$HOME/.skillspector-venv/bin/skillspector"
THRESHOLD=40
FORCE=false

if [ $# -lt 1 ]; then
  echo "Usage: $0 <git-repo-or-path> [--force]"
  echo "Example: $0 https://github.com/someone/skills.git"
  exit 1
fi

TARGET="$1"
[ "${2:-}" = "--force" ] && FORCE=true

# Clone if git repo
if [[ "$TARGET" == *".git" ]] || [[ "$TARGET" == http* ]] || [[ "$TARGET" == git@* ]]; then
  TMPDIR=$(mktemp -d)
  echo "Cloning $TARGET..."
  git clone "$TARGET" "$TMPDIR/repo" 2>/dev/null
  SCAN_PATH="$TMPDIR/repo"
else
  SCAN_PATH="$TARGET"
fi

# Scan
echo ""
echo "🔍 Scanning skills for security risks..."
echo ""

RESULT=$($SCANNER scan "$SCAN_PATH" --no-llm --format json 2>/dev/null)
SCORE=$(echo "$RESULT" | jq -r '.risk_assessment.score // 0')
SEVERITY=$(echo "$RESULT" | jq -r '.risk_assessment.severity // "UNKNOWN"')
RECOMMENDATION=$(echo "$RESULT" | jq -r '.risk_assessment.recommendation // "UNKNOWN"')
ISSUES=$(echo "$RESULT" | jq -r '.issues | length // 0')

echo "  Score:          $SCORE/100"
echo "  Severity:       $SEVERITY"
echo "  Recommendation: $RECOMMENDATION"
echo "  Issues found:   $ISSUES"
echo ""

if [ "$SCORE" -gt "$THRESHOLD" ] && [ "$FORCE" = false ]; then
  echo "❌ BLOCKED: Risk score $SCORE exceeds threshold $THRESHOLD."
  echo "   Run with --force to override."
  echo ""
  # Show issues
  echo "$RESULT" | jq -r '.issues[]? | "   ⚠️  [\(.severity)] \(.category): \(.description[0:100])"'
  [ -n "${TMPDIR:-}" ] && rm -rf "$TMPDIR"
  exit 1
fi

# Install
echo "✅ Security scan passed. Installing skills..."
echo ""

SKILL_FILES=$(find "$SCAN_PATH" -name "SKILL.md" 2>/dev/null)
INSTALLED=0

for skill_file in $SKILL_FILES; do
  SKILL_DIR=$(dirname "$skill_file")
  SKILL_NAME=$(basename "$SKILL_DIR")
  
  if [ -d "$SKILLS_DIR/$SKILL_NAME" ]; then
    echo "  ↻ Updating: $SKILL_NAME"
  else
    echo "  + Installing: $SKILL_NAME"
  fi
  
  cp -R "$SKILL_DIR" "$SKILLS_DIR/"
  INSTALLED=$((INSTALLED + 1))
done

echo ""
echo "✅ Installed $INSTALLED skills to $SKILLS_DIR/"

# Cleanup
[ -n "${TMPDIR:-}" ] && rm -rf "$TMPDIR"
