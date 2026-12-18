// The directive text the retrospective hooks inject: the nudge and the dispatch directive. Pure text builders
// over run ids and options; retro-lib.mjs re-exports them for the hooks that import them from there.

import { isPlain } from './lib/plain.mjs';
import { forClass } from '../scripts/lib/dispatch-policy.mjs';
import { projectForClass } from '../scripts/lib/dispatch-overlay.mjs';

// ONE invocation covering every run: `--run` repeats and the skill analyzes the union of the runs.
function runCommand(runIds, sessionDir) {
  const dir = sessionDir ? ` --session-dir "${sessionDir}"` : '';
  return `\`/session-retrospective ${runIds.map((id) => `--run ${id}`).join(' ')}${dir}\``;
}

// The session folder of a main transcript path: `<dir>.jsonl` sits beside `<dir>`. A path that does not end
// in `.jsonl` (case-sensitive) names no folder.
function sessionDirOf(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.endsWith('.jsonl')) return '';
  return transcriptPath.replaceAll('\\', '/').slice(0, -'.jsonl'.length);
}

/**
 * Nudge text: ONE `/session-retrospective` invocation naming every run, plus the session folder when
 * `opts.transcriptPath` names one. `opts.failed` is the second-failure form (the dispatched
 * retrospective failed twice; this nudge is the last word on it).
 */
export function buildNudge(runIds, opts = {}) {
  const list = (runIds || []).filter(Boolean);
  const sessionDir = sessionDirOf(isPlain(opts) ? opts.transcriptPath : undefined);
  const failed = isPlain(opts) && opts.failed === true;
  const tail =
    `Skip if background tasks or subagents are still running (revisit once they finish), ` +
    `or if this was minor housekeeping.`;
  if (list.length === 0) {
    const invoke = sessionDir ? `\`/session-retrospective --session-dir "${sessionDir}"\`` : '`/session-retrospective`';
    return `Retrospective suggested — an implementation run closed. ` +
      `Consider running ${invoke} to capture learnings before the session ends. ${tail}`;
  }
  if (failed) {
    return `Retrospective suggested — the dispatched retrospective for run(s) ${list.join(', ')} failed twice and will not be dispatched again. ` +
      `Run ${runCommand(list, sessionDir)} yourself if the learnings are worth capturing.`;
  }
  return `Retrospective suggested — a run closed (run(s): ${list.join(', ')}). ` +
    `Consider running ${runCommand(list, sessionDir)} to capture learnings before the session ends. ${tail}`;
}

/**
 * fixCycle ({[runId]: baseRunLabel}, optional): runs in `runIds` that are fix-cycle runs. Their
 * retrospective reports the base run's whole failure loop, so the directive names each base run.
 * opts.director: the caller is a director session; memory: lines are relayed, not saved.
 * opts.stale: the scope ids (an array; a string or `true` also reads) of scopes that never completed.
 */
export function buildDispatch(runIds, ancestorId, fixCycle, opts = {}) {
  const list = (runIds || []).filter(Boolean);
  const ancestor = ancestorId || 'none configured';
  const sessionDir = sessionDirOf(isPlain(opts) ? opts.transcriptPath : undefined);
  const invoke = list.length === 0 ? (sessionDir ? `\`/session-retrospective --session-dir "${sessionDir}"\`` : '`/session-retrospective`') : runCommand(list, sessionDir);
  const run8 = list.length === 0 ? 'unknown' : String(list[0]).slice(0, 8).toLowerCase();
  // The retrospective agent runs at the dispatch policy's `research` class.
  // The project overlay applies; a hook never fails on a client file, so a bad overlay falls back to the plugin class.
  let research;
  try {
    research = projectForClass('research');
  } catch {
    research = forClass('research');
  }
  const { model, effort } = research;
  const loops = list.filter((id) => isPlain(fixCycle) && typeof fixCycle[id] === 'string').map((id) => `${id} (base run ${fixCycle[id]})`);
  const loopNote = loops.length === 0 ? '' :
    `Fix-cycle run(s) ${loops.join(', ')}: report the base run's whole fix loop (every -a<n> cycle so far) in the fix-cycle section. `;
  const staleIds = isPlain(opts) && Array.isArray(opts.stale) ? opts.stale.map((v) => String(v).slice(0, 8)).filter(Boolean) : [];
  const staleNote = isPlain(opts) && (staleIds.length > 0 || opts.stale === true || (typeof opts.stale === 'string' && opts.stale !== ''))
    ? `Scope(s) ${staleIds.length > 0 ? staleIds.join(', ') : typeof opts.stale === 'string' ? opts.stale.slice(0, 8) : 'unknown'} never completed: start the retrospective title with [stale]. `
    : '';
  // A director session cannot write memory files (director-guard denies Write and Edit): it relays the lines instead.
  const memoryNote = isPlain(opts) && opts.director === true
    ? 'relay each memory: line of its result in your report to the user (this session cannot write memory files). '
    : 'save each memory: line of its result to your memory. ';
  return `Retrospective dispatch (mode: dispatch). Run ${list.join(', ')} closed. ${loopNote}${staleNote}` +
    `This directive is durable — act on it at the next run boundary: if background tasks or subagents ` +
    `are still running, hold it and dispatch only after the last of them completes and its results are ` +
    `processed. If further dispatch directives arrive while holding, merge them: dispatch ONE retrospective ` +
    `covering the union of their runs, with the description of the first run of the union and the session folder. When it returns, ${memoryNote}Dispatch exactly ONE background retrospective via the Agent tool: ` +
    `subagent_type "general-purpose", description "retrospective:${run8}", model "${model}", effort "${effort}", run_in_background true, prompt: invoke ` +
    `${invoke}, project ancestorId ${ancestor}, work ONLY from durable MCP ` +
    `state (closure-record + dispatch-provenance notes, schema config, agent-observation items — no ` +
    `conversation context), write the retrospective into the process-global 'Session Retrospectives' ` +
    `container, return only the retrospective item UUID, a 2-3 line ` +
    `headline and any memory: lines.`;
}
