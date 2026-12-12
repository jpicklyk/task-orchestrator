#!/usr/bin/env node
// Orchestrator Rules Hook - SessionStart (every source, compact included). Injects the TEXT of the rules the root's
// orchestrator binding names, so the orchestrator holds them without a fetch it may skip and gets them again after
// compaction. Separate from session-start.mjs so the block has its own additionalContext budget (the host caps one
// hook string; lib/orchestrator-rule-text.mjs holds the 9,000-character ceiling, source order and fit).
//
// The skills line also names the plugin's own session mechanics skills (SESSION_MECHANICS_SKILLS), ahead of the bound
// ones, so compaction brings them back. The session marker holds the binding only.
//
// Gates, in order (each answers `{}`): headless iteration, subagent (the director gate comes after the marker write) -> no located config or no project.rootId ->
// knowledge session. An orchestration session with a project or personal root otherwise resolves the block and writes
// the session marker `orchestrator-rules` (the SubagentStart hook reads it, so it needs no network). A director session
// (marker, or SessionStart agent_type naming the director) gets the marker but no text. Fail-open: any throw yields `{}`.
import { isHeadlessIteration, isSubagentInvocation, isDirectorSession, isDirectorAgentType } from './execution-mode.mjs';
import { readHookInput } from './lib/stdin.mjs';
import { locateConfig } from './config-locator.mjs';
import { runHook } from './lib/hook-main.mjs';
import { isKnowledgeSession } from './lib/session-profile.mjs';
import { collectOrchestratorRegistrations } from './lib/mcp-registrations.mjs';
import {
  resolveOrchestratorRuleText,
  renderOrchestratorBlock,
  writeRulesCache,
  locationFingerprint,
} from './lib/orchestrator-rule-text.mjs';
import { SESSION_MECHANICS_SKILLS } from './lib/orchestrator-binding.mjs';

const startedAt = Date.now();

await runHook(async () => {
  const input = readHookInput() ?? {};
  if (isHeadlessIteration() || isSubagentInvocation(input)) return {};
  const loc = locateConfig({ cwd: process.cwd(), env: process.env });
  if (!loc || loc.scope === 'none' || !loc.path || !loc.rootId) return {};
  let registrations = [];
  try {
    registrations = collectOrchestratorRegistrations({ cwd: process.cwd(), env: process.env });
  } catch {
    // Fail-open: no registrations.
  }
  if (isKnowledgeSession({ configText: loc.text, registrations })) return {};

  const plan = await resolveOrchestratorRuleText({ rootId: loc.rootId, startedAt });
  writeRulesCache(input.session_id, plan, locationFingerprint(loc));
  if (isDirectorSession(input) || isDirectorAgentType(input.agent_type)) return {};

  const skills = [...new Set([...SESSION_MECHANICS_SKILLS, ...plan.skills])];
  const { text } = renderOrchestratorBlock({ ...plan, skills });
  if (!text) return {};
  return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } };
});
