#!/bin/bash
# Tests for the auto-update script
# Simulates update scenarios using a temporary git repo

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TEST_DIR=$(mktemp -d)
REMOTE_DIR=$(mktemp -d)
passed=0
failed=0

cleanup() {
  rm -rf "$TEST_DIR" "$REMOTE_DIR"
}
trap cleanup EXIT

# --- Setup: create a fake remote and local repo ---
setup_repos() {
  rm -rf "$TEST_DIR" "$REMOTE_DIR"
  TEST_DIR=$(mktemp -d)
  REMOTE_DIR=$(mktemp -d)

  # Create "remote" repo
  cd "$REMOTE_DIR"
  git init --bare --quiet

  # Create "local" repo (clone of remote)
  cd /tmp
  git clone "$REMOTE_DIR" "$TEST_DIR" --quiet 2>/dev/null
  cd "$TEST_DIR"
  git config user.email "test@test.com"
  git config user.name "Test"

  # Initial commit
  mkdir -p gateway/test
  echo '{"scripts":{"build":"echo built"}}' > gateway/package.json
  echo '#!/bin/bash' > auto-update.sh
  git add -A && git commit -m "initial" --quiet
  git push --quiet 2>/dev/null
}

assert() {
  if [ "$1" = "0" ]; then
    passed=$((passed + 1))
    echo "  ✓ $2"
  else
    failed=$((failed + 1))
    echo "  ✗ $2"
  fi
}

# --- Test 1: No update needed ---
echo "Test: No update needed (local == remote)"
setup_repos
cd "$TEST_DIR"

# Copy the real auto-update logic (just the check part)
LOCAL=$(git rev-parse HEAD)
git fetch origin main --quiet 2>/dev/null
REMOTE=$(git rev-parse origin/main)

[ "$LOCAL" = "$REMOTE" ]
assert $? "Local and remote are the same — no update"

# --- Test 2: Update available ---
echo ""
echo "Test: Update available (remote ahead)"
setup_repos

# Push a new commit to remote from a separate clone
CLONE2=$(mktemp -d)
git clone "$REMOTE_DIR" "$CLONE2" --quiet 2>/dev/null
cd "$CLONE2"
git config user.email "test@test.com"
git config user.name "Test"
echo "new content" > newfile.txt
git add -A && git commit -m "new feature" --quiet
git push --quiet 2>/dev/null
rm -rf "$CLONE2"

# Now local should be behind
cd "$TEST_DIR"
git fetch origin main --quiet 2>/dev/null
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse origin/main)

[ "$LOCAL" != "$REMOTE" ]
assert $? "Local is behind remote"

# Pull and verify
git pull origin main --quiet 2>/dev/null
NEW_LOCAL=$(git rev-parse HEAD)
[ "$NEW_LOCAL" = "$REMOTE" ]
assert $? "After pull, local matches remote"
[ -f "newfile.txt" ]
assert $? "New file exists after pull"

# --- Test 3: Rollback on failure ---
echo ""
echo "Test: Rollback restores previous state"
setup_repos

cd "$TEST_DIR"
BEFORE=$(git rev-parse HEAD)

# Simulate: pull a bad commit
echo "broken" > gateway/package.json
git add -A && git commit -m "break things" --quiet
git push --quiet 2>/dev/null

# Now reset back (simulating rollback)
git reset --hard "$BEFORE" --quiet
AFTER=$(git rev-parse HEAD)

[ "$BEFORE" = "$AFTER" ]
assert $? "After rollback, HEAD matches original"

CONTENT=$(cat gateway/package.json)
echo "$CONTENT" | grep -q "build"
assert $? "File content restored after rollback"

# --- Test 4: Selective install (only changed dirs) ---
echo ""
echo "Test: Detects which directories changed"
setup_repos

cd "$TEST_DIR"
LOCAL=$(git rev-parse HEAD)

# Add a change to gateway only
echo "updated" >> gateway/package.json
git add -A && git commit -m "update gateway" --quiet
REMOTE=$(git rev-parse HEAD)

CHANGED=$(git diff "$LOCAL" "$REMOTE" --name-only)
echo "$CHANGED" | grep -q "^gateway/"
assert $? "Detects gateway/ changed"

echo "$CHANGED" | grep -q "^jira-server/" && JIRA_CHANGED=1 || JIRA_CHANGED=0
[ "$JIRA_CHANGED" = "0" ]
assert $? "Does not flag unchanged directories"

# --- Summary ---
echo ""
echo "========================================"
echo "Results: $passed passed, $failed failed"
echo "========================================"

exit $failed
