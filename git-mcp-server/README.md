# Git + GitHub MCP Server


> **⚠️ This is a legacy compatibility shim.** The active source code has moved to `packages/git-server/`. This directory is kept for backward compatibility only. All new development should happen in the packages directory.

Local git operations and GitHub API access in a single MCP server (36 tools).

## Env Vars

| Variable | Required | Description |
|----------|----------|-------------|
| `GITHUB_TOKEN` | For `gh_*` tools | [GitHub PAT](https://github.com/settings/tokens) with `repo`, `workflow`, `read:org` scopes |
| `REPOS_DIR` | No | Root directory for repos (defaults to cwd) |

## Local Git Tools (18)

| Tool | Description |
|------|-------------|
| `git_status` | Get working tree status |
| `git_log` | Get commit log |
| `git_diff` | Show diff of working tree or between refs |
| `git_branch` | List, create, or delete branches |
| `git_checkout` | Checkout a branch or ref |
| `git_commit` | Stage and commit changes |
| `git_pull` | Pull from remote |
| `git_push` | Push to remote |
| `git_clone` | Clone a repository |
| `git_stash` | Stash or pop changes |
| `git_show` | Show a commit's details and stats |
| `git_blame` | Show line-by-line blame for a file |
| `git_tag` | List or create tags |
| `git_merge` | Merge a branch into current branch |
| `git_rebase` | Rebase current branch onto another |
| `git_cherry_pick` | Cherry-pick a commit |
| `git_reset` | Reset HEAD to a ref |
| `git_remote` | List or manage remotes |

## GitHub API Tools (18)

| Tool | Description |
|------|-------------|
| `gh_pr_list` | List pull requests |
| `gh_pr_get` | Get pull request details |
| `gh_pr_create` | Create a pull request |
| `gh_pr_merge` | Merge a pull request |
| `gh_pr_review` | Submit a pull request review |
| `gh_pr_diff` | Get the diff of a pull request |
| `gh_issue_list` | List issues |
| `gh_issue_create` | Create an issue |
| `gh_issue_comment` | Add a comment to an issue or PR |
| `gh_repo_info` | Get repository information |
| `gh_actions_list` | List recent workflow runs |
| `gh_actions_rerun` | Re-run a failed workflow |
| `gh_search_code` | Search code across GitHub |
| `gh_search_repos` | Search repositories on GitHub |
| `gh_release_list` | List releases |
| `gh_release_create` | Create a release |
| `gh_branch_protection` | Get branch protection rules |
| `gh_collaborators` | List repository collaborators |
