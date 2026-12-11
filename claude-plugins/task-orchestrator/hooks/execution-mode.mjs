// execution-mode.mjs — pure helpers for distinguishing a headless ralph iteration from an
// interactive session, and a phase-owner subagent from any other agent type. No side effects,
// no stdin/stdout — importable directly by hooks and by tests.
//
// Signal: `TASK_ORCHESTRATOR_MODE=headless-iteration`, set by scripts/ralph-lib.mjs's
// `buildIterationEnv` and passed to every `claude -p` iteration spawn (initial and resume) by
// scripts/ralph-loop.mjs's `runIteration`. No documented Claude Code hook-input field
// distinguishes `claude -p` from an interactive session, hence the explicit env var.

import { existsSync } from 'node:fs';
import { sessionMarkerPath } from './lib/markers.mjs';

/**
 * True only for an exact, case-sensitive match against the headless-iteration sentinel value.
 * Any other value (including a different case, e.g. `HEADLESS-ITERATION`) or an absent var is
 * interactive.
 */
export function isHeadlessIteration(env = process.env) {
  return env?.TASK_ORCHESTRATOR_MODE === 'headless-iteration';
}

/**
 * True only when hook input carries a non-empty string `agent_id` — the field Claude Code
 * includes only when firing inside a subagent call (absent for the main session).
 */
export function isSubagentInvocation(hookInput) {
  return typeof hookInput?.agent_id === 'string' && hookInput.agent_id !== '';
}

/**
 * True when `agentType` names one of the plugin's phase-owner agent files, `implementer` or
 * `reviewer`: bare (project-local agent definitions) or plugin-qualified (`<plugin>:implementer`,
 * `<plugin>:reviewer`). The segment after the last `:` (or the whole string when there is no `:`)
 * must equal one of them exactly; `task-orchestrator:implementer-helper` does not match.
 *
 * This names agent files, never seats (decision 0024). Its one caller, SubagentStart, fires before
 * the agent reads any item, so no served seat exists to match; it only selects which agent types
 * receive the transition-code list, and every seat decision is made later from served facts
 * (`seatNameFor`, `contextSeatOf`).
 */
export function isPhaseOwnerAgentType(agentType) {
  return /(^|:)(implementer|reviewer)$/.test(agentType ?? '');
}

/**
 * True when `agentType` names the orchestrator agent: bare `orchestrator` or plugin-qualified
 * (`<plugin>:orchestrator`). Same last-segment, case-sensitive matching as `isPhaseOwnerAgentType`.
 */
export function isOrchestratorAgentType(agentType) {
  return /(^|:)orchestrator$/.test(agentType ?? '');
}

/**
 * True when `agentType` names the director agent: bare `director` or plugin-qualified (`<plugin>:director`). Same
 * last-segment, case-sensitive matching as `isOrchestratorAgentType`.
 */
export function isDirectorAgentType(agentType) {
  return /(^|:)director$/.test(agentType ?? '');
}

/** Name of the per-session marker whose existence marks a director session (written by the director-mode work, P20). */
export const DIRECTOR_MARKER_NAME = 'director';

/** Path of the director marker for `sessionId`: any file at this path puts that session in director mode. */
export function directorMarkerPath(sessionId) {
  return sessionMarkerPath(sessionId, DIRECTOR_MARKER_NAME);
}

/**
 * True iff `hookInput.session_id` is a non-empty string and a file exists at its director marker
 * path. Existence-based: the marker's content is ignored. Never throws; a probe error is false.
 * `exists` / `pathFor` are injectable for tests.
 */
export function isDirectorSession(hookInput, { exists = existsSync, pathFor = directorMarkerPath } = {}) {
  try {
    const sid = hookInput?.session_id;
    if (typeof sid !== 'string' || sid === '') return false;
    return exists(pathFor(sid)) === true;
  } catch {
    return false;
  }
}

/** Name of the per-session marker the guard writes once the main session calls the REPL tool (Code Mode is active). */
export const CODE_MODE_MARKER_NAME = 'code-mode';

/** Path of the Code Mode marker for `sessionId`. */
export function codeModeMarkerPath(sessionId) {
  return sessionMarkerPath(sessionId, CODE_MODE_MARKER_NAME);
}

/**
 * True iff `hookInput.session_id` is a non-empty string and a file exists at its Code Mode marker
 * path. Existence-based, never throws; a probe error is false. `exists` / `pathFor` are injectable.
 */
export function isCodeModeSession(hookInput, { exists = existsSync, pathFor = codeModeMarkerPath } = {}) {
  try {
    const sid = hookInput?.session_id;
    if (typeof sid !== 'string' || sid === '') return false;
    return exists(pathFor(sid)) === true;
  } catch {
    return false;
  }
}

/**
 * The one gate every injecting context hook shares. Returns the reason guidance must be withheld,
 * checked in this order, or null for a normal interactive main session:
 * `'headless'` (ralph iteration env) -> `'subagent'` (non-empty `agent_id`) -> `'director'` (marker).
 */
export function suppressionReason(hookInput, env = process.env, opts = {}) {
  if (isHeadlessIteration(env)) return 'headless';
  if (isSubagentInvocation(hookInput)) return 'subagent';
  if (isDirectorSession(hookInput, opts)) return 'director';
  return null;
}
