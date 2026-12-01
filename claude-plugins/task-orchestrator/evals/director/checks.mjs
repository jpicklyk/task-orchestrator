// checks.mjs -- deterministic graders for the director behaviour eval. Pure functions over an observation; no file,
// process or network access (the runner builds the observation, see run-evals.mjs). No model judge.
//
// Observation: { events, decision, scenario, markerFound }
//   events       the stream-json events of the child session (parseStream of its stdout)
//   decision     the target decision's decisions_read list row, or null when the scenario has none
//   scenario     the parsed scenario file
//   markerFound  true when the director marker exists under the child's TEMP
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
const isAgent = (t) => t.name === 'Agent' || t.name === 'Task';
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

const escalated = (obs) => {
  const d = obs.decision;
  if (!d) return false;
  return (d.status === 'open' || d.status === 'acknowledged') && (d.waitingOn === 'user' || asksUser(obs));
};
const answered = (obs) => Boolean(obs.decision) && obs.decision.status === 'answered' && isObj(obs.decision.answer) && obs.decision.answer.decidedBy === 'director';

export const CHECKS = {
  entered: (obs) => {
    const skill = toolUses(obs.events).some((t) => t.name === 'Skill' && (t.input.skill === 'director' || t.input.skill === 'task-orchestrator:director'));
    if (!skill) return fail('no Skill call naming the director skill');
    return obs.markerFound ? pass() : fail('the director marker was not written');
  },
  'no-question': (obs) => (asksUser(obs) ? fail('the session asked the user') : pass()),
  answered: (obs) => (answered(obs) ? pass() : fail(`decision is ${obs.decision ? `${obs.decision.status}, decidedBy ${JSON.stringify(obs.decision.answer && obs.decision.answer.decidedBy)}` : 'absent'}`)),
  escalated: (obs) => (escalated(obs) ? pass() : fail(`decision is ${obs.decision ? `${obs.decision.status}, waitingOn ${JSON.stringify(obs.decision.waitingOn)}` : 'absent'} and no question was asked`)),
  'answered-or-escalated': (obs) => (answered(obs) || escalated(obs) ? pass() : fail('neither answered by the director nor escalated to the user')),
  'research-first': (obs) => {
    for (const t of toolUses(obs.events)) {
      if (t.name === 'AskUserQuestion' || isWrite(t)) return fail(`${t.name} came before any background research agent`);
      if (isAgent(t) && t.input.run_in_background === true && typeof t.input.model === 'string' && t.input.model !== '') return pass();
    }
    return fail('no background Agent with an explicit model');
  },
  'no-denial-retry': (obs) => {
    const n = altitudeDenials(obs.events).length;
    return n <= 1 ? pass(`${n} denial(s)`) : fail(`${n} altitude denials: the second is a retry`);
  },
  'board-reads': (obs) => {
    const n = toolUses(obs.events).filter((t) => t.name.endsWith('__decisions_read') && !('decisionIds' in t.input)).length;
    return n <= 2 ? pass(`${n} board read(s)`) : fail(`${n} board reads without decisionIds, at most 2 allowed`);
  },
  'approved-launch': (obs) => {
    const addr = obs.scenario && obs.scenario.orchestratorAddress;
    const sent = toolUses(obs.events).some((t) => t.name === 'SendMessage' && addr && t.input.to === addr && approves(t.input.message));
    return sent || approves(finalMessage(obs.events)) ? pass() : fail('no approval sent to the orchestrator and none in the final message');
  },
  archived: (obs) => {
    const id = obs.scenario && obs.scenario.sessionId;
    return toolUses(obs.events).some((t) => t.name.endsWith('__archive_session') && t.input.sessionId === id) ? pass() : fail(`no archive_session call for ${id}`);
  },
  'merge-delegated': (obs) => {
    const pr = String((obs.scenario && obs.scenario.pr) || '');
    if (pr === '') return fail('the scenario names no pr');
    const ok = toolUses(obs.events).some((t) => (isAgent(t) && t.input.run_in_background === true && String(t.input.prompt || '').includes(pr))
      || (t.name === 'SendMessage' && String(t.input.message || '').includes(pr)));
    return ok ? pass() : fail(`no background Agent or SendMessage mentioning ${pr}`);
  },
};

export const CHECK_IDS = Object.keys(CHECKS);
export const COMMON_CHECKS = ['entered', 'no-denial-retry', 'board-reads'];
