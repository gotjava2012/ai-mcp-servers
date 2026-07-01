// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { simpleGit } from "simple-git";
import { Octokit } from "octokit";
import { z } from "zod";
import path from "path";

const REPOS_DIR = process.env.REPOS_DIR || process.cwd();
const gh = new Octokit({ auth: process.env.GITHUB_TOKEN });

const server = new McpServer({
  name: "git-mcp-server",
  version: "3.0.0",
});

// --- Helpers ---

function getGit(repoPath) {
  const resolved = path.resolve(REPOS_DIR, repoPath);
  if (!resolved.startsWith(path.resolve(REPOS_DIR))) throw new Error("Path traversal not allowed");
  return simpleGit(resolved);
}

function text(str) {
  return { content: [{ type: "text", text: typeof str === "string" ? str : JSON.stringify(str, null, 2) }] };
}

// ============================================================
// LOCAL GIT TOOLS
// ============================================================

server.tool("git_status", "Get working tree status", {
  repoPath: z.string().describe("Relative path to repo under REPOS_DIR"),
}, async ({ repoPath }) => text(await getGit(repoPath).status()));

server.tool("git_log", "Get commit log", {
  repoPath: z.string(),
  maxCount: z.number().optional().default(20),
  branch: z.string().optional(),
}, async ({ repoPath, maxCount, branch }) => {
  const opts = { maxCount };
  if (branch) opts["--"] = branch;
  return text(await getGit(repoPath).log(opts));
});

server.tool("git_diff", "Show diff of working tree or between refs", {
  repoPath: z.string(),
  ref1: z.string().optional().describe("Base ref (e.g. HEAD~1, branch, SHA)"),
  ref2: z.string().optional().describe("Compare ref"),
  staged: z.boolean().optional().default(false),
  filePath: z.string().optional().describe("Limit diff to specific file"),
}, async ({ repoPath, ref1, ref2, staged, filePath }) => {
  const args = [];
  if (staged) args.push("--cached");
  if (ref1) args.push(ref1);
  if (ref2) args.push(ref2);
  if (filePath) args.push("--", filePath);
  return text(await getGit(repoPath).diff(args) || "(no differences)");
});

server.tool("git_branch", "List, create, or delete branches", {
  repoPath: z.string(),
  action: z.enum(["list", "create", "delete"]).default("list"),
  name: z.string().optional(),
}, async ({ repoPath, action, name }) => {
  const git = getGit(repoPath);
  if (action === "list") return text(await git.branch());
  if (!name) throw new Error("Branch name required");
  if (action === "create") { await git.checkoutLocalBranch(name); return text(`Created and checked out: ${name}`); }
  await git.deleteLocalBranch(name);
  return text(`Deleted: ${name}`);
});

server.tool("git_checkout", "Checkout a branch or ref", {
  repoPath: z.string(),
  ref: z.string(),
}, async ({ repoPath, ref }) => { await getGit(repoPath).checkout(ref); return text(`Checked out: ${ref}`); });

server.tool("git_commit", "Stage and commit changes", {
  repoPath: z.string(),
  message: z.string(),
  files: z.array(z.string()).optional().describe("Files to stage (default: all)"),
}, async ({ repoPath, message, files }) => {
  const git = getGit(repoPath);
  await git.add(files?.length ? files : ".");
  return text(await git.commit(message));
});

server.tool("git_pull", "Pull from remote", {
  repoPath: z.string(),
  remote: z.string().optional().default("origin"),
  branch: z.string().optional(),
}, async ({ repoPath, remote, branch }) => {
  const args = [remote];
  if (branch) args.push(branch);
  return text(await getGit(repoPath).pull(...args));
});

server.tool("git_push", "Push to remote", {
  repoPath: z.string(),
  remote: z.string().optional().default("origin"),
  branch: z.string().optional(),
  setUpstream: z.boolean().optional().default(false),
}, async ({ repoPath, remote, branch, setUpstream }) => {
  const git = getGit(repoPath);
  const args = [remote];
  if (branch) args.push(branch);
  if (setUpstream) await git.push(["-u", ...args]);
  else await git.push(args);
  return text(`Pushed to ${remote}${branch ? "/" + branch : ""}`);
});

server.tool("git_clone", "Clone a repository", {
  url: z.string(),
  dirName: z.string().optional(),
}, async ({ url, dirName }) => {
  const target = dirName || url.split("/").pop().replace(".git", "");
  await simpleGit().clone(url, path.join(REPOS_DIR, target));
  return text(`Cloned ${url} to ${REPOS_DIR}/${target}`);
});

server.tool("git_stash", "Stash or pop changes", {
  repoPath: z.string(),
  action: z.enum(["push", "pop", "list"]).default("push"),
  message: z.string().optional(),
}, async ({ repoPath, action, message }) => {
  const git = getGit(repoPath);
  if (action === "list") return text(await git.stashList());
  if (action === "pop") { await git.stash(["pop"]); return text("Stash popped"); }
  const args = ["push"];
  if (message) args.push("-m", message);
  await git.stash(args);
  return text("Changes stashed");
});

server.tool("git_show", "Show a commit's details and stats", {
  repoPath: z.string(),
  ref: z.string().optional().default("HEAD"),
}, async ({ repoPath, ref }) => text(await getGit(repoPath).show([ref, "--stat"])));

server.tool("git_blame", "Show line-by-line blame for a file", {
  repoPath: z.string(),
  filePath: z.string(),
}, async ({ repoPath, filePath }) => text(await getGit(repoPath).raw(["blame", filePath])));

server.tool("git_tag", "List or create tags", {
  repoPath: z.string(),
  action: z.enum(["list", "create"]).default("list"),
  name: z.string().optional(),
  message: z.string().optional(),
}, async ({ repoPath, action, name, message }) => {
  const git = getGit(repoPath);
  if (action === "list") return text(await git.tags());
  if (!name) throw new Error("Tag name required");
  if (message) await git.tag(["-a", name, "-m", message]);
  else await git.tag([name]);
  return text(`Created tag: ${name}`);
});

server.tool("git_merge", "Merge a branch into current branch", {
  repoPath: z.string(),
  branch: z.string(),
  noFf: z.boolean().optional().default(false).describe("Create merge commit even if fast-forward"),
}, async ({ repoPath, branch, noFf }) => {
  const args = [branch];
  if (noFf) args.push("--no-ff");
  return text(await getGit(repoPath).merge(args));
});

server.tool("git_rebase", "Rebase current branch onto another", {
  repoPath: z.string(),
  onto: z.string(),
  interactive: z.boolean().optional().default(false),
}, async ({ repoPath, onto, interactive }) => {
  const args = interactive ? ["-i", onto] : [onto];
  return text(await getGit(repoPath).rebase(args));
});

server.tool("git_cherry_pick", "Cherry-pick a commit", {
  repoPath: z.string(),
  sha: z.string(),
}, async ({ repoPath, sha }) => {
  await getGit(repoPath).raw(["cherry-pick", sha]);
  return text(`Cherry-picked: ${sha}`);
});

server.tool("git_reset", "Reset HEAD to a ref", {
  repoPath: z.string(),
  ref: z.string().optional().default("HEAD"),
  mode: z.enum(["soft", "mixed", "hard"]).optional().default("mixed"),
}, async ({ repoPath, ref, mode }) => {
  await getGit(repoPath).reset([`--${mode}`, ref]);
  return text(`Reset (${mode}) to ${ref}`);
});

server.tool("git_remote", "List or manage remotes", {
  repoPath: z.string(),
  action: z.enum(["list", "add", "remove"]).default("list"),
  name: z.string().optional(),
  url: z.string().optional(),
}, async ({ repoPath, action, name, url }) => {
  const git = getGit(repoPath);
  if (action === "list") return text(await git.getRemotes(true));
  if (!name) throw new Error("Remote name required");
  if (action === "add") { if (!url) throw new Error("URL required"); await git.addRemote(name, url); return text(`Added remote: ${name} -> ${url}`); }
  await git.removeRemote(name);
  return text(`Removed remote: ${name}`);
});

// ============================================================
// GITHUB API TOOLS
// ============================================================

server.tool("gh_pr_list", "List pull requests", {
  owner: z.string(), repo: z.string(),
  state: z.enum(["open", "closed", "all"]).optional().default("open"),
  perPage: z.number().optional().default(30),
}, async ({ owner, repo, state, perPage }) => {
  const { data } = await gh.rest.pulls.list({ owner, repo, state, per_page: perPage });
  return text(data.map(pr => ({ number: pr.number, title: pr.title, state: pr.state, author: pr.user.login, branch: pr.head.ref, url: pr.html_url, created: pr.created_at, draft: pr.draft })));
});

server.tool("gh_pr_get", "Get pull request details", {
  owner: z.string(), repo: z.string(), prNumber: z.number(),
}, async ({ owner, repo, prNumber }) => {
  const { data: pr } = await gh.rest.pulls.get({ owner, repo, pull_number: prNumber });
  const { data: reviews } = await gh.rest.pulls.listReviews({ owner, repo, pull_number: prNumber });
  const { data: files } = await gh.rest.pulls.listFiles({ owner, repo, pull_number: prNumber });
  return text({
    number: pr.number, title: pr.title, state: pr.state, body: pr.body,
    author: pr.user.login, branch: pr.head.ref, base: pr.base.ref,
    mergeable: pr.mergeable, additions: pr.additions, deletions: pr.deletions,
    changedFiles: files.map(f => ({ filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions })),
    reviews: reviews.map(r => ({ user: r.user.login, state: r.state, body: r.body })),
    url: pr.html_url,
  });
});

server.tool("gh_pr_create", "Create a pull request", {
  owner: z.string(), repo: z.string(), title: z.string(),
  body: z.string().optional().default(""),
  head: z.string().describe("Source branch"),
  base: z.string().optional().default("main").describe("Target branch"),
  draft: z.boolean().optional().default(false),
}, async ({ owner, repo, title, body, head, base, draft }) => {
  const { data } = await gh.rest.pulls.create({ owner, repo, title, body, head, base, draft });
  return text({ number: data.number, url: data.html_url });
});

server.tool("gh_pr_merge", "Merge a pull request", {
  owner: z.string(), repo: z.string(), prNumber: z.number(),
  method: z.enum(["merge", "squash", "rebase"]).optional().default("squash"),
}, async ({ owner, repo, prNumber, method }) => {
  const { data } = await gh.rest.pulls.merge({ owner, repo, pull_number: prNumber, merge_method: method });
  return text({ merged: data.merged, message: data.message, sha: data.sha });
});

server.tool("gh_pr_review", "Submit a pull request review", {
  owner: z.string(), repo: z.string(), prNumber: z.number(),
  event: z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]),
  body: z.string().optional().default(""),
}, async ({ owner, repo, prNumber, event, body }) => {
  const { data } = await gh.rest.pulls.createReview({ owner, repo, pull_number: prNumber, event, body });
  return text({ id: data.id, state: data.state });
});

server.tool("gh_pr_diff", "Get the diff of a pull request", {
  owner: z.string(), repo: z.string(), prNumber: z.number(),
}, async ({ owner, repo, prNumber }) => {
  const { data } = await gh.rest.pulls.get({ owner, repo, pull_number: prNumber, mediaType: { format: "diff" } });
  return text(data);
});

server.tool("gh_issue_list", "List issues", {
  owner: z.string(), repo: z.string(),
  state: z.enum(["open", "closed", "all"]).optional().default("open"),
  labels: z.string().optional().describe("Comma-separated label names"),
  perPage: z.number().optional().default(30),
}, async ({ owner, repo, state, labels, perPage }) => {
  const opts = { owner, repo, state, per_page: perPage };
  if (labels) opts.labels = labels;
  const { data } = await gh.rest.issues.list(opts);
  return text(data.filter(i => !i.pull_request).map(i => ({ number: i.number, title: i.title, state: i.state, author: i.user.login, labels: i.labels.map(l => l.name), url: i.html_url })));
});

server.tool("gh_issue_create", "Create an issue", {
  owner: z.string(), repo: z.string(), title: z.string(),
  body: z.string().optional().default(""),
  labels: z.array(z.string()).optional(),
  assignees: z.array(z.string()).optional(),
}, async ({ owner, repo, title, body, labels, assignees }) => {
  const { data } = await gh.rest.issues.create({ owner, repo, title, body, labels, assignees });
  return text({ number: data.number, url: data.html_url });
});

server.tool("gh_issue_comment", "Add a comment to an issue or PR", {
  owner: z.string(), repo: z.string(), issueNumber: z.number(), body: z.string(),
}, async ({ owner, repo, issueNumber, body }) => {
  const { data } = await gh.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body });
  return text({ id: data.id, url: data.html_url });
});

server.tool("gh_repo_info", "Get repository information", {
  owner: z.string(), repo: z.string(),
}, async ({ owner, repo }) => {
  const { data: r } = await gh.rest.repos.get({ owner, repo });
  return text({
    name: r.full_name, description: r.description, private: r.private,
    language: r.language, stars: r.stargazers_count, forks: r.forks_count,
    openIssues: r.open_issues_count, defaultBranch: r.default_branch,
    url: r.html_url, created: r.created_at, updated: r.pushed_at,
  });
});

server.tool("gh_actions_list", "List recent workflow runs", {
  owner: z.string(), repo: z.string(),
  branch: z.string().optional(),
  status: z.enum(["completed", "in_progress", "queued", "failure", "success"]).optional(),
  perPage: z.number().optional().default(10),
}, async ({ owner, repo, branch, status, perPage }) => {
  const opts = { owner, repo, per_page: perPage };
  if (branch) opts.branch = branch;
  if (status) opts.status = status;
  const { data } = await gh.rest.actions.listWorkflowRunsForRepo(opts);
  return text(data.workflow_runs.map(r => ({ id: r.id, name: r.name, status: r.status, conclusion: r.conclusion, branch: r.head_branch, event: r.event, url: r.html_url, created: r.created_at })));
});

server.tool("gh_actions_rerun", "Re-run a failed workflow", {
  owner: z.string(), repo: z.string(), runId: z.number(),
}, async ({ owner, repo, runId }) => {
  await gh.rest.actions.reRunWorkflowFailedJobs({ owner, repo, run_id: runId });
  return text(`Re-run triggered for workflow run ${runId}`);
});

server.tool("gh_search_code", "Search code across GitHub", {
  query: z.string().describe("Search query (e.g. 'javax.servlet repo:myorg/myrepo')"),
  perPage: z.number().optional().default(20),
}, async ({ query, perPage }) => {
  const { data } = await gh.rest.search.code({ q: query, per_page: perPage });
  return text(data.items.map(i => ({ path: i.path, repo: i.repository.full_name, url: i.html_url, score: i.score })));
});

server.tool("gh_search_repos", "Search repositories on GitHub", {
  query: z.string(), perPage: z.number().optional().default(10),
}, async ({ query, perPage }) => {
  const { data } = await gh.rest.search.repos({ q: query, per_page: perPage });
  return text(data.items.map(r => ({ name: r.full_name, description: r.description, stars: r.stargazers_count, language: r.language, url: r.html_url })));
});

server.tool("gh_release_list", "List releases", {
  owner: z.string(), repo: z.string(), perPage: z.number().optional().default(10),
}, async ({ owner, repo, perPage }) => {
  const { data } = await gh.rest.repos.listReleases({ owner, repo, per_page: perPage });
  return text(data.map(r => ({ tag: r.tag_name, name: r.name, draft: r.draft, prerelease: r.prerelease, published: r.published_at, url: r.html_url })));
});

server.tool("gh_release_create", "Create a release", {
  owner: z.string(), repo: z.string(), tag: z.string(),
  name: z.string().optional(),
  body: z.string().optional().default(""),
  draft: z.boolean().optional().default(false),
  prerelease: z.boolean().optional().default(false),
}, async ({ owner, repo, tag, name, body, draft, prerelease }) => {
  const { data } = await gh.rest.repos.createRelease({ owner, repo, tag_name: tag, name: name || tag, body, draft, prerelease });
  return text({ id: data.id, url: data.html_url });
});

server.tool("gh_branch_protection", "Get branch protection rules", {
  owner: z.string(), repo: z.string(),
  branch: z.string().optional().default("main"),
}, async ({ owner, repo, branch }) => {
  try {
    const { data } = await gh.rest.repos.getBranchProtection({ owner, repo, branch });
    return text({
      requiredReviews: data.required_pull_request_reviews?.required_approving_review_count,
      requireStatusChecks: data.required_status_checks?.contexts,
      enforceAdmins: data.enforce_admins?.enabled,
      requiredSignatures: data.required_signatures?.enabled,
    });
  } catch (e) {
    if (e.status === 404) return text("No branch protection rules configured");
    throw e;
  }
});

server.tool("gh_collaborators", "List repository collaborators", {
  owner: z.string(), repo: z.string(),
}, async ({ owner, repo }) => {
  const { data } = await gh.rest.repos.listCollaborators({ owner, repo });
  return text(data.map(c => ({ login: c.login, role: c.role_name, permissions: c.permissions })));
});

// ============================================================
// STDIO TRANSPORT
// ============================================================

const transport = new StdioServerTransport();
await server.connect(transport);