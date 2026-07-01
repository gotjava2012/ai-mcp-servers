// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

#!/usr/bin/env node
/**
 * Intelligence Module — Adds learning capabilities to the profile agent.
 * Features:
 * 1. Workflow pattern detection (auto-suggest next action)
 * 2. Correction memory → enforced rules
 * 3. Time-aware context
 * 4. Project affinity decay
 * 5. Failure pattern learning (wrong→right arg mapping)
 * 6. Response preference learning
 * 7. Relationship graph (PRs→stories→epics→repos)
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";

const INTEL_PATH = join(homedir(), ".ai-mcp-servers", "intelligence.json");

function loadIntel() {
  if (existsSync(INTEL_PATH)) {
    try { return JSON.parse(readFileSync(INTEL_PATH, "utf-8")); } catch { }
  }
  return {
    workflowSequences: {},    // tool chain patterns
    argCorrections: {},       // wrong→right arg mappings per tool
    responsePrefs: {},        // task type → format preference
    timeContext: {},          // hour → typical activities
    projectAffinity: {},      // repo → { score, lastTouched }
    relationshipGraph: {},    // entity → connections
    correctionEnforcements: [], // corrections promoted to gateway pre-hooks
  };
}

function saveIntel(intel) {
  const dir = join(homedir(), ".ai-mcp-servers");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(INTEL_PATH, JSON.stringify(intel, null, 2));
}

// --- 1. Workflow Pattern Detection ---

function learnWorkflowSequences(sessions, intel) {
  for (const session of sessions) {
    const tools = session.toolCalls || [];
    for (let i = 0; i < tools.length - 1; i++) {
      const pair = `${tools[i]}→${tools[i + 1]}`;
      const triple = i < tools.length - 2 ? `${tools[i]}→${tools[i + 1]}→${tools[i + 2]}` : null;
      
      intel.workflowSequences[pair] = (intel.workflowSequences[pair] || 0) + 1;
      if (triple) {
        intel.workflowSequences[triple] = (intel.workflowSequences[triple] || 0) + 1;
      }
    }
  }

  // Prune sequences seen fewer than 3 times
  for (const [key, count] of Object.entries(intel.workflowSequences)) {
    if (count < 3) delete intel.workflowSequences[key];
  }
}

function predictNextTool(lastTool, intel) {
  const candidates = [];
  for (const [seq, count] of Object.entries(intel.workflowSequences)) {
    const parts = seq.split("→");
    if (parts[0] === lastTool && parts.length >= 2) {
      candidates.push({ next: parts[1], count });
    }
  }
  return candidates.sort((a, b) => b.count - a.count).slice(0, 3);
}

// --- 2. Correction → Enforced Rules ---

function learnCorrections(sessions, intel) {
  const correctionPhrases = /^(no|wrong|that's not|thats not|incorrect|not that|revert|undo|never)/i;

  for (const session of sessions) {
    const events = session.events || [];
    for (let i = 0; i < events.length - 1; i++) {
      if (events[i].type === "tool" && events[i + 1].type === "prompt") {
        const prompt = events[i + 1].value;
        if (correctionPhrases.test(prompt.trim())) {
          const tool = events[i].value;
          if (!intel.argCorrections[tool]) intel.argCorrections[tool] = [];
          intel.argCorrections[tool].push({
            correction: prompt.slice(0, 200),
            timestamp: Date.now(),
          });
          // Keep only last 10 corrections per tool
          intel.argCorrections[tool] = intel.argCorrections[tool].slice(-10);
        }
      }
    }
  }
}

// --- 3. Time-Aware Context ---

function learnTimeContext(sessions, intel) {
  for (const session of sessions) {
    const tools = session.toolCalls || [];
    const timestamps = session.timestamps || [];
    if (timestamps.length === 0) continue;

    const hour = new Date(timestamps[0]).getHours();
    if (!intel.timeContext[hour]) intel.timeContext[hour] = {};

    for (const tool of tools) {
      const category = categorizeToolCall(tool);
      intel.timeContext[hour][category] = (intel.timeContext[hour][category] || 0) + 1;
    }
  }
}

function categorizeToolCall(tool) {
  if (/jira_search|jira_get/.test(tool)) return "jira-read";
  if (/jira_add|jira_update|jira_transition|jira_create/.test(tool)) return "jira-write";
  if (/git_|gh_pr|gh_search/.test(tool)) return "git-pr";
  if (/dynatrace|search_logs|list_problems/.test(tool)) return "observability";
  if (/aws|UseAws|codepipeline|ecs/.test(tool)) return "aws";
  if (/FileWrite|FileRead|ExecuteCmd/.test(tool)) return "coding";
  return "other";
}

function getTimeBasedContext(intel) {
  const hour = new Date().getHours();
  const activities = intel.timeContext[hour] || {};
  const sorted = Object.entries(activities).sort((a, b) => b[1] - a[1]);
  return sorted.slice(0, 3).map(([activity]) => activity);
}

// --- 4. Project Affinity Decay ---

const DECAY_FACTOR = 0.95; // daily decay
const TOUCH_BOOST = 10;

function updateProjectAffinity(sessions, intel) {
  // Decay all existing scores
  const now = Date.now();
  for (const [repo, data] of Object.entries(intel.projectAffinity)) {
    const daysSince = (now - data.lastTouched) / (24 * 60 * 60 * 1000);
    data.score *= Math.pow(DECAY_FACTOR, daysSince);
    if (data.score < 0.1) delete intel.projectAffinity[repo];
  }

  // Boost repos mentioned in recent sessions
  const repoPattern = /\b(ai-[a-z-]+|ngp-[a-z-]+|assessment-[a-z-]+|pdla-[a-z-]+)\b/g;
  for (const session of sessions) {
    const text = (session.prompts || []).join(" ");
    let match;
    while ((match = repoPattern.exec(text)) !== null) {
      const repo = match[1];
      if (!intel.projectAffinity[repo]) intel.projectAffinity[repo] = { score: 0, lastTouched: now };
      intel.projectAffinity[repo].score += TOUCH_BOOST;
      intel.projectAffinity[repo].lastTouched = now;
    }
  }
}

function getTopProjects(intel, limit = 5) {
  return Object.entries(intel.projectAffinity)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, limit)
    .map(([repo, data]) => ({ repo, score: Math.round(data.score) }));
}

// --- 5. Failure Pattern Learning ---

function learnFailurePatterns(sessions, intel) {
  for (const session of sessions) {
    const events = session.events || [];
    for (let i = 0; i < events.length - 2; i++) {
      // Pattern: tool fails → same tool succeeds with different args
      if (events[i].type === "tool" && events[i + 1].type === "prompt" && events[i + 2].type === "tool") {
        if (events[i].value === events[i + 2].value) {
          const tool = events[i].value;
          const correction = events[i + 1].value;
          if (!intel.argCorrections[tool]) intel.argCorrections[tool] = [];
          // Store the correction that led to success
          const existing = intel.argCorrections[tool].find(c => c.correction === correction);
          if (!existing) {
            intel.argCorrections[tool].push({ correction, count: 1, timestamp: Date.now() });
          } else {
            existing.count = (existing.count || 0) + 1;
          }
        }
      }
    }
  }
}

// --- 6. Response Preference Learning ---

function learnResponsePreferences(sessions, intel) {
  const prefPatterns = [
    { pattern: /copy.?paste|plain text/i, pref: "plain-text" },
    { pattern: /spreadsheet|excel|xlsx/i, pref: "spreadsheet" },
    { pattern: /table|format.?as.?table/i, pref: "table" },
    { pattern: /bullet|list/i, pref: "bullets" },
    { pattern: /concise|short|brief/i, pref: "concise" },
    { pattern: /detail|explain|verbose/i, pref: "detailed" },
    { pattern: /open it/i, pref: "auto-open-files" },
  ];

  for (const session of sessions) {
    for (const prompt of session.prompts || []) {
      for (const { pattern, pref } of prefPatterns) {
        if (pattern.test(prompt)) {
          intel.responsePrefs[pref] = (intel.responsePrefs[pref] || 0) + 1;
        }
      }
    }
  }
}

function getPreferredFormats(intel) {
  return Object.entries(intel.responsePrefs)
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([pref]) => pref);
}

// --- 7. Relationship Graph ---

function buildRelationshipGraph(sessions, intel) {
  const jiraPattern = /([A-Z]{2,10}\d*-\d+)/g;
  const prPattern = /#(\d+).*?(ai-[a-z-]+|ngp-[a-z-]+)/gi;
  const repoPattern = /\b(ai-[a-z-]+|ngp-[a-z-]+)\b/g;

  for (const session of sessions) {
    const text = (session.prompts || []).join(" ");
    const tickets = [...new Set((text.match(jiraPattern) || []).filter(t => !/^(CVE|CWE)-/.test(t)))];
    const repos = [...new Set(text.match(repoPattern) || [])];

    // Link tickets mentioned together
    for (let i = 0; i < tickets.length; i++) {
      if (!intel.relationshipGraph[tickets[i]]) intel.relationshipGraph[tickets[i]] = { type: "ticket", links: {} };
      for (let j = i + 1; j < tickets.length; j++) {
        intel.relationshipGraph[tickets[i]].links[tickets[j]] = 
          (intel.relationshipGraph[tickets[i]].links[tickets[j]] || 0) + 1;
      }
      // Link tickets to repos
      for (const repo of repos) {
        intel.relationshipGraph[tickets[i]].links[repo] = 
          (intel.relationshipGraph[tickets[i]].links[repo] || 0) + 1;
      }
    }

    // Link repos mentioned together
    for (const repo of repos) {
      if (!intel.relationshipGraph[repo]) intel.relationshipGraph[repo] = { type: "repo", links: {} };
      for (const ticket of tickets) {
        intel.relationshipGraph[repo].links[ticket] = 
          (intel.relationshipGraph[repo].links[ticket] || 0) + 1;
      }
    }
  }

  // Prune weak links
  for (const [entity, data] of Object.entries(intel.relationshipGraph)) {
    for (const [link, count] of Object.entries(data.links)) {
      if (count < 2) delete data.links[link];
    }
    if (Object.keys(data.links).length === 0) delete intel.relationshipGraph[entity];
  }
}

function getRelated(entity, intel) {
  const node = intel.relationshipGraph[entity];
  if (!node) return [];
  return Object.entries(node.links)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([linked, strength]) => ({ entity: linked, strength }));
}

// --- Main: Run all learners ---

function runIntelligence(sessions) {
  const intel = loadIntel();

  learnWorkflowSequences(sessions, intel);
  learnCorrections(sessions, intel);
  learnTimeContext(sessions, intel);
  updateProjectAffinity(sessions, intel);
  learnFailurePatterns(sessions, intel);
  learnResponsePreferences(sessions, intel);
  buildRelationshipGraph(sessions, intel);

  saveIntel(intel);

  return {
    topProjects: getTopProjects(intel),
    typicalNow: getTimeBasedContext(intel),
    preferredFormats: getPreferredFormats(intel),
  };
}

export { runIntelligence, loadIntel, saveIntel, predictNextTool, getTopProjects, getRelated, getPreferredFormats, getTimeBasedContext };