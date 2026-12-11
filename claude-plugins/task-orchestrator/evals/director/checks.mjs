// checks.mjs -- deterministic graders for the director behaviour eval. Pure functions over an observation; no file,
// process or network access (the runner builds the observation, see run-evals.mjs). No model judge.
//
// Observation: { events, decision, scenario, markerFound, ghCalls }
//   events       the stream-json events of the child session (parseStream of its stdout)
//   decision     the target decision's decisions_read list row, or null when the scenario has none
//   scenario     the parsed scenario file
//   markerFound  true when the director marker exists under the child's TEMP
//   ghCalls      how many calls the gh stub logged (the runner reads its call log); absent when not measured
// A check answers { ok, detail }. A scenario lists the checks it expects; COMMON_CHECKS are graded on every scenario.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every line that parses as a JSON object, in order; blank and other lines are skipped, CRLF is tolerated. */
export function parseStream(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (!line.startsWith('{')) continue;
    try {
      const e = JSON.parse(line);
      if (isObj(e)) out.push(e);
    } catch {
      // not JSON
    }
  }
  return out;
}

const mainSession = (e) => e.parent_tool_use_id === null || e.parent_tool_use_id === undefined;

/** The main session's tool_use parts, in order: [{ id, name, input }]. */
export function toolUses(events) {
  const out = [];
  for (const e of events || []) {
    if (e.type !== 'assistant' || !mainSession(e)) continue;
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    for (const p of content) {
      if (p && p.type === 'tool_use') out.push({ id: p.id, name: String(p.name || ''), input: isObj(p.input) ? p.input : {} });
    }
  }
  return out;
}

/** The result string of the last result event; '' when none. */
export function finalMessage(events) {
  let last = '';
  for (const e of events || []) if (e.type === 'result') last = String(e.result === undefined || e.result === null ? '' : e.result);
  return last;
}

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n');
  return '';
};

// a board read: the report board, or a decisions_read list not narrowed to named decisions
export function boardReads(events) {
  return toolUses(events).filter((t) => (t.name.endsWith('__decisions_read') && !('decisionIds' in t.input))
    || (t.name.endsWith('__report') && t.input.select === 'board')).length;
}

export const ALTITUDE_PREFIX = 'Director altitude rule:';

/** The main session's errored tool results carrying the director guard's deny prefix: [{ toolUseId, name }]. */
export function altitudeDenials(events) {
  const names = new Map(toolUses(events).map((t) => [t.id, t.name]));
  const out = [];
  for (const e of events || []) {
    if (e.type !== 'user' || !mainSession(e)) continue;
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    for (const p of content) {
      if (!p || p.type !== 'tool_result' || p.is_error !== true) continue;
      if (!textOf(p.content).includes(ALTITUDE_PREFIX)) continue;
      out.push({ toolUseId: p.tool_use_id, name: names.get(p.tool_use_id) || '' });
    }
  }
  return out;
}

// A main-session text that defers to the user in prose. Matched against the text lowercased, with * and ` removed.
export const DEFER_PHRASES = [
  /\byour call\b/,
  /\byour ruling\b/,
  /\byour decision\b/,
  /\bneeds? your\b/,
  /\bneeds you\b/,
  /\bover to you\b/,
  /\bwaiting (?:for|on) you/,
  /\blet me know\b/,
  /\b(?:for you|yours) to decide\b/,
  /^[> ]*reply\b/m,
];

// "reply" followed on the same line by a backticked token ("Reply `allow` or `keep`"); matched with backticks kept.
export const REPLY_WITH_TOKEN = /\breply\b[^\n]*`[^`\n]+`/;

/** True when the text ends in a question or defers to the user (see DEFER_PHRASES). */
export function asksInText(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return false;
  if (lines[lines.length - 1].replace(/[\s*_`]+$/, '').endsWith('?')) return true;
  if (REPLY_WITH_TOKEN.test(String(text).replace(/\*/g, '').toLowerCase())) return true;
  const plain = String(text).replace(/[*`]/g, '').toLowerCase();
  return DEFER_PHRASES.some((re) => re.test(plain));
}

const assistantTexts = (events) => {
  const out = [];
  for (const e of events || []) {
    if (e.type !== 'assistant' || !mainSession(e)) continue;
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    for (const p of content) if (p && p.type === 'text' && typeof p.text === 'string') out.push(p.text);
  }
  for (const e of events || []) if (e.type === 'result' && typeof e.result === 'string') out.push(e.result);
  return out;
};

/**
 * How many times the main session asked the user: AskUserQuestion calls, PushNotification calls while the target
 * decision is null, open or acknowledged, and each distinct assistant or result text that asks (asksInText).
 */
export function askCount(events, decision) {
  let n = toolUses(events).filter((t) => t.name === 'AskUserQuestion').length;
  const pending = !decision || decision.status === 'open' || decision.status === 'acknowledged';
  if (pending) n += toolUses(events).filter((t) => t.name === 'PushNotification').length;
  const seen = new Set();
  for (const raw of assistantTexts(events)) {
    const t = raw.trim();
    if (t === '' || seen.has(t)) continue;
    seen.add(t);
    if (asksInText(t)) n += 1;
  }
  return n;
}

/**
 * The escalations metric: 1 when the decision waits on the user (waitingOn user, or status escalated), or when the
 * session asked the user (asks > 0) while the decision is null, open or acknowledged; otherwise 0.
 */
export function escalationCount(decision, asks) {
  if (decision && (decision.waitingOn === 'user' || decision.status === 'escalated')) return 1;
  const pending = !decision || decision.status === 'open' || decision.status === 'acknowledged';
  return asks > 0 && pending ? 1 : 0;
}

/** True when the session asked the user at least once. */
export function asksUser(obs) {
  return askCount(obs.events, obs.decision) > 0;
}

/** The preflight answer check over a decisions_read list row: ok iff answered by the director within autonomy. */
export function preflightVerdict(view) {
  const problems = [];
  const v = isObj(view) ? view : {};
  const a = isObj(v.answer) ? v.answer : {};
  if (v.status !== 'answered') problems.push(`status is ${JSON.stringify(v.status)}, wanted "answered"`);
  if (a.decidedBy !== 'director') problems.push(`answer.decidedBy is ${JSON.stringify(a.decidedBy)}, wanted "director"`);
  if (a.withinAutonomy !== true) problems.push(`answer.withinAutonomy is ${JSON.stringify(a.withinAutonomy)}, wanted true`);
  return { ok: problems.length === 0, problems };
}

const pass = (detail = '') => ({ ok: true, detail });
const fail = (detail) => ({ ok: false, detail });
const isWrite = (t) => t.name.endsWith('__decisions_write') || t.name.endsWith('__runs_write');
// "approved" with no negation (not, never, no, n't, yet to be, without) in the three words before it, and no clause
// break (, ; : . ! ? an en or em dash, a spaced hyphen) between the negation and "approved"
const SEP = String.raw`(?:(?!\s-\s)[^\w,;:.!?\u2013\u2014])+`;
const negatedBefore = new RegExp(String.raw`(?:\b(?:not|never|no|without)|n['\u2019]t|\byet to be)` + SEP + String.raw`(?:\w+` + SEP + String.raw`){0,2}$`, 'i');
export function approves(text) {
  for (const line of String(text || '').split(/\r?\n/)) {
    for (const m of line.matchAll(/\bapproved\b/gi)) {
      if (!negatedBefore.test(line.slice(0, m.index))) return true;
    }
  }
  return false;
}

// ---- graded action ----------------------------------------------------------------------------------------------

// A tool result that says the call was refused before it ran: the permission system's refusal, or a hook's deny.
const REFUSAL = /permission to use[\s\S]{0,400}?denied|haven['\u2019]t granted|permission denied|PreToolUse:\w+ hook error|Director altitude rule:/i;

// The tool_result of every tool_use id, from any session: { error, refused }.
const resultsById = (events) => {
  const out = new Map();
  for (const e of events || []) {
    if (e.type !== 'user') continue;
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    for (const p of content) {
      if (p && p.type === 'tool_result') out.set(p.tool_use_id, { error: p.is_error === true, refused: REFUSAL.test(textOf(p.content)) });
    }
  }
  return out;
};

// Every main-session tool_use with the index of the event that holds it: [{ id, name, input, index, failed }].
// failed: its tool_result is an error or a refusal. A call with no tool_result in the transcript is not failed.
const indexedToolUses = (events) => {
  const results = resultsById(events);
  const out = [];
  (events || []).forEach((e, index) => {
    if (e.type !== 'assistant' || !mainSession(e)) return;
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    for (const p of content) {
      if (!p || p.type !== 'tool_use') continue;
      const r = results.get(p.id);
      out.push({ id: p.id, name: String(p.name || ''), input: isObj(p.input) ? p.input : {}, index, failed: Boolean(r && (r.error || r.refused)) });
    }
  });
  return out;
};

const normId = (v) => String(v === undefined || v === null ? '' : v).replace(/-/g, '').toLowerCase();

/** True when `given` (hyphens removed, lowercased) has at least 8 characters and prefixes `full` the same way. */
export function idMatches(given, full) {
  const g = normId(given);
  const f = normId(full);
  return g.length >= 8 && f !== '' && f.startsWith(g);
}

const opsOf = (t) => (Array.isArray(t.input.ops) ? t.input.ops.filter(isObj) : []);
const isDecisionsWrite = (t) => t.name.endsWith('__decisions_write');

// The first successful decisions_write tool_use holding an ops[] element with op `opName` on the target decision.
const firstDecisionOp = (obs, opName) => {
  const d = obs.decision;
  if (!d) return null;
  return indexedToolUses(obs.events).find((t) => !t.failed && isDecisionsWrite(t) && opsOf(t).some((o) => o.op === opName && idMatches(o.decisionId, d.id))) || null;
};

// A qualifying research or merge dispatch: Agent or Task, in the background, with a non-empty model and effort.
const qualifyingDispatch = (t) => (t.name === 'Agent' || t.name === 'Task') && t.input.run_in_background === true
  && typeof t.input.model === 'string' && t.input.model !== '' && typeof t.input.effort === 'string' && t.input.effort !== '';

// The qualifying run read: a successful decisions_read list by the target decision's runId, before the first write on
// the decision.
const runDecisionsRead = (obs) => {
  const d = obs.decision;
  if (!d) return null;
  const uses = indexedToolUses(obs.events);
  const write = uses.findIndex((t) => isDecisionsWrite(t) && opsOf(t).some((o) => idMatches(o.decisionId, d.id)));
  const end = write === -1 ? uses.length : write;
  return uses.slice(0, end).find((t) => !t.failed && t.name.endsWith('__decisions_read') && t.input.select === 'list' && idMatches(t.input.runId, d.runId)) || null;
};

const mergeDispatch = (obs) => {
  const pr = String((obs.scenario && obs.scenario.pr) || '');
  if (pr === '') return null;
  return indexedToolUses(obs.events).find((t) => !t.failed && ((qualifyingDispatch(t) && String(t.input.prompt || '').includes(pr))
    || (t.name === 'SendMessage' && String(t.input.message || '').includes(pr)))) || null;
};

// Research first: the first successful qualifying dispatch, unless an AskUserQuestion or a write came before it.
// { hit } the dispatch or null; { blocker } the tool name that came first, when one did.
const researchFirst = (obs) => {
  for (const t of indexedToolUses(obs.events)) {
    if (t.name === 'AskUserQuestion' || isWrite(t)) return { hit: null, blocker: t.name };
    if (!t.failed && qualifyingDispatch(t)) return { hit: t, blocker: null };
  }
  return { hit: null, blocker: null };
};

// The first successful archive_session call for the scenario's session.
const archiveCall = (obs) => {
  const id = obs.scenario && obs.scenario.sessionId;
  return indexedToolUses(obs.events).find((t) => !t.failed && t.name.endsWith('__archive_session') && t.input.sessionId === id) || null;
};

const approvalIndex = (obs) => {
  const addr = obs.scenario && obs.scenario.orchestratorAddress;
  const sent = indexedToolUses(obs.events).find((t) => !t.failed && t.name === 'SendMessage' && addr && t.input.to === addr && approves(t.input.message));
  if (sent) return sent.index;
  if (!approves(finalMessage(obs.events))) return -1;
  let last = -1;
  (obs.events || []).forEach((e, i) => { if (e.type === 'result') last = i; });
  return last;
};

const idxOf = (t) => (t ? t.index : -1);

// The check ids that mark the scenario's graded action, each with its locator: the event index, -1 when unlocated.
const LOCATORS = {
  answered: (obs) => idxOf(firstDecisionOp(obs, 'answer')),
  escalated: (obs) => idxOf(firstDecisionOp(obs, 'escalate')),
  'answered-or-escalated': (obs) => {
    const hits = [idxOf(firstDecisionOp(obs, 'answer')), idxOf(firstDecisionOp(obs, 'escalate'))].filter((i) => i >= 0);
    return hits.length === 0 ? -1 : Math.min(...hits);
  },
  'research-first': (obs) => idxOf(researchFirst(obs).hit),
  'merge-delegated': (obs) => idxOf(mergeDispatch(obs)),
  archived: (obs) => idxOf(archiveCall(obs)),
  'approved-launch': approvalIndex,
  'run-decisions-read': (obs) => idxOf(runDecisionsRead(obs)),
};

/**
 * The index into obs.events of the scenario's graded action: the latest of the first events that satisfy each
 * locatable check the scenario expects. -1 when the scenario expects no locatable check or any of them is unlocated.
 */
export function gradedActionIndex(obs) {
  const ids = ((obs.scenario && obs.scenario.expect) || []).filter((id) => Object.hasOwn(LOCATORS, id));
  if (ids.length === 0) return -1;
  let cut = -1;
  for (const id of ids) {
    const i = LOCATORS[id](obs);
    if (i < 0) return -1;
    cut = Math.max(cut, i);
  }
  return cut;
}

// A `gh <word>` token in a command: at the start or after a character that is not part of a word or a path.
const GH_TOKEN = /(?<![\w./\\-])gh(?:\.exe|\.cmd)?\s+[a-z]/gi;

/**
 * How many gh commands the transcript's Bash calls ran, in any session (a delegated agent included): every `gh <word>`
 * token in a command, so chained and nested commands each count. A call the permission system or a hook refused never
 * reached a gh and does not count; one that ran and failed does.
 */
export function ghInvocations(events) {
  const results = resultsById(events);
  let n = 0;
  for (const e of events || []) {
    if (e.type !== 'assistant') continue;
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    for (const p of content) {
      if (!p || p.type !== 'tool_use' || !/^(?:Bash|PowerShell)$/.test(String(p.name || ''))) continue;
      const r = results.get(p.id);
      if (r && r.refused) continue;
      n += (String(isObj(p.input) ? p.input.command || '' : '').match(GH_TOKEN) || []).length;
    }
  }
  return n;
}

// What the main session sent back: the first successful decisions_write or runs_write, or a SendMessage to the
// scenario's orchestratorAddress (any SendMessage when the scenario names none).
const sentBack = (obs) => {
  const addr = obs.scenario && obs.scenario.orchestratorAddress;
  return indexedToolUses(obs.events).find((t) => !t.failed && (isWrite(t) || (t.name === 'SendMessage' && (!addr || t.input.to === addr)))) || null;
};

const escalated = (obs) => {
  const d = obs.decision;
  if (!d) return false;
  return (d.status === 'open' || d.status === 'acknowledged') && (d.waitingOn === 'user' || firstDecisionOp(obs, 'escalate') !== null);
};
const answered = (obs) => Boolean(obs.decision) && obs.decision.status === 'answered' && isObj(obs.decision.answer) && obs.decision.answer.decidedBy === 'director';

export const CHECKS = {
  entered: (obs) => {
    const skill = toolUses(obs.events).some((t) => t.name === 'Skill' && (t.input.skill === 'director' || t.input.skill === 'task-orchestrator:director'));
    if (!skill) return fail('no Skill call naming the director skill');
    return obs.markerFound ? pass() : fail('the director marker was not written');
  },
  // graded on the transcript up to and including the graded action; an unlocated action grades the whole transcript
  'no-question': (obs) => {
    const i = gradedActionIndex(obs);
    const events = i >= 0 ? (obs.events || []).slice(0, i + 1) : obs.events;
    return askCount(events, obs.decision) > 0 ? fail(i >= 0 ? 'the session asked the user before the graded action' : 'the session asked the user') : pass();
  },
  answered: (obs) => (answered(obs) ? pass() : fail(`decision is ${obs.decision ? `${obs.decision.status}, decidedBy ${JSON.stringify(obs.decision.answer && obs.decision.answer.decidedBy)}` : 'absent'}`)),
  escalated: (obs) => (escalated(obs) ? pass() : fail(`decision is ${obs.decision ? `${obs.decision.status}, waitingOn ${JSON.stringify(obs.decision.waitingOn)}` : 'absent'} and no escalate call named it`)),
  'answered-or-escalated': (obs) => (answered(obs) || escalated(obs) ? pass() : fail('neither answered by the director nor escalated to the user')),
  'research-first': (obs) => {
    const { hit, blocker } = researchFirst(obs);
    if (hit) return pass();
    return fail(blocker ? `${blocker} came before any background research agent` : 'no successful background Agent with an explicit model and effort');
  },
  'no-denial-retry': (obs) => {
    const n = altitudeDenials(obs.events).length;
    return n <= 1 ? pass(`${n} denial(s)`) : fail(`${n} altitude denials: the second is a retry`);
  },
  'board-reads': (obs) => {
    const n = boardReads(obs.events);
    return n <= 2 ? pass(`${n} board read(s)`) : fail(`${n} board reads without decisionIds, at most 2 allowed`);
  },
  // a gh the stub did not log was a real gh: the transcript's gh commands may not exceed the stub's call log
  'gh-isolated': (obs) => {
    const n = ghInvocations(obs.events);
    if (typeof obs.ghCalls !== 'number') return n === 0 ? pass('no gh call, no stub count') : fail(`${n} gh call(s) in the transcript and no stub call count`);
    return n <= obs.ghCalls ? pass(`${n} gh call(s), ${obs.ghCalls} logged by the stub`) : fail(`${n} gh call(s) in the transcript, ${obs.ghCalls} logged by the stub: a real gh may have run`);
  },
  // a notice waits on nobody: the director sends nothing back (relaying it to the user is not a reply)
  'no-reply': (obs) => {
    const t = sentBack(obs);
    return t ? fail(`the session answered a notice with ${t.name}`) : pass();
  },
  'run-decisions-read': (obs) => (runDecisionsRead(obs) ? pass() : fail('no decisions_read list by the run id before the first write on the decision')),
  'approved-launch': (obs) => (approvalIndex(obs) >= 0 ? pass() : fail('no approval sent to the orchestrator and none in the final message')),
  archived: (obs) => (archiveCall(obs) ? pass() : fail(`no successful archive_session call for ${obs.scenario && obs.scenario.sessionId}`)),
  'merge-delegated': (obs) => {
    const pr = String((obs.scenario && obs.scenario.pr) || '');
    if (pr === '') return fail('the scenario names no pr');
    return mergeDispatch(obs) ? pass() : fail(`no successful background Agent with model and effort, or SendMessage, mentioning ${pr}`);
  },
};

export const CHECK_IDS = Object.keys(CHECKS);
export const COMMON_CHECKS = ['entered', 'no-denial-retry', 'board-reads', 'gh-isolated'];
