#!/bin/bash
# Setup bundled tools: skills, codebase-memory-mcp, and skillspector
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
SKILLS_DIR="$HOME/.kiro/steering/skills"

echo "🔧 Setting up bundled packages..."
echo ""

# 1. Install Matt Pocock skills to ~/.kiro/steering/skills/
echo "📚 Installing skills to $SKILLS_DIR..."
mkdir -p "$SKILLS_DIR"

INSTALLED=0
for skill_file in $(find "$PROJECT_DIR/packages/skills" -name "SKILL.md" 2>/dev/null); do
  SKILL_DIR=$(dirname "$skill_file")
  SKILL_NAME=$(basename "$SKILL_DIR")
  cp -R "$SKILL_DIR" "$SKILLS_DIR/"
  INSTALLED=$((INSTALLED + 1))
done
echo "   ✅ Installed $INSTALLED skills"
echo ""

# 2. Install codebase-memory-mcp
echo "🧠 Setting up codebase-memory-mcp..."
if [ -f "$PROJECT_DIR/packages/codebase-memory-mcp/package.json" ]; then
  cd "$PROJECT_DIR/packages/codebase-memory-mcp"
  npm install --silent 2>/dev/null && echo "   ✅ Dependencies installed" || echo "   ⚠️  npm install failed (may need manual setup)"
  cd "$PROJECT_DIR"
else
  echo "   ⚠️  package.json not found"
fi
echo ""

# 3. Install SkillSpector
echo "🔍 Setting up SkillSpector..."
if [ -f "$PROJECT_DIR/packages/skillspector/setup.py" ] || [ -f "$PROJECT_DIR/packages/skillspector/pyproject.toml" ]; then
  if ! command -v skillspector &>/dev/null; then
    python3 -m venv "$HOME/.skillspector-venv" 2>/dev/null || true
    "$HOME/.skillspector-venv/bin/pip" install -e "$PROJECT_DIR/packages/skillspector" --quiet 2>/dev/null \
      && echo "   ✅ SkillSpector installed to ~/.skillspector-venv/" \
      || echo "   ⚠️  pip install failed (may need manual setup)"
  else
    echo "   ✅ SkillSpector already installed"
  fi
else
  echo "   ⚠️  No setup.py/pyproject.toml found — check packages/skillspector/"
fi
echo ""

echo "✅ Setup complete!"
echo ""
echo "Usage:"
echo "  Skills:              Already active in ~/.kiro/steering/skills/"
echo "  Codebase Memory:     Configure in your MCP client settings"
echo "  SkillSpector:        $SCRIPT_DIR/install-skill.sh <repo-url>"
echo "  Scan skills:         $SCRIPT_DIR/skillspector-scan.sh"
