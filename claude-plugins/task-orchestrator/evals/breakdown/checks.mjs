// checks.mjs -- graders of the breakdown eval, pure over one observation:
//   { scenario, events, parentId, items: [{id, title, type, parentId}], edges: [{from, to, type}],
//     notes: [{itemId, key}], declaredNoteKeys: [string] }
// `events` is the stream-json of the graded prompt (with --include-hook-events); for a compaction scenario it is
// the /compact turn followed by the graded turn. Each check returns {ok, detail}.
import { parseStream, toolUses } from '../director/checks.mjs';

export { parseStream, toolUses };

export const SKILL = 'task-orchestrator:breakdown';
const SKILLS_PREFIX = 'ORCHESTRATOR SKILLS:';

const result = (ok, detail) => ({ ok: Boolean(ok), detail });

/** The text every SessionStart hook injected, with the source the host named (startup, resume, compact). */
export function sessionStartTexts(events) {
  const out = [];
  for (const e of events || []) {
    if (e.type !== 'system' || e.subtype !== 'hook_response' || e.hook_event !== 'SessionStart') continue;
    try {
      const text = JSON.parse(e.output).hookSpecificOutput.additionalContext;
      if (typeof text === 'string') out.push({ source: String(e.hook_name || '').split(':')[1] || '', text });
    } catch {
      // a hook that answered nothing
    }
  }
  return out;
}

const namesBreakdown = (text) =>
  text.split('\n').some((l) => l.includes(SKILLS_PREFIX) && l.slice(l.indexOf(SKILLS_PREFIX)).includes(SKILL));

/** True when a Skill call for the breakdown skill has a result that is not an error. */
export function skillLoaded(events) {
  const calls = new Set(toolUses(events).filter((t) => t.name === 'Skill' && t.input.skill === SKILL).map((t) => t.id));
  for (const e of events || []) {
    if (e.type !== 'user' || !Array.isArray(e.message?.content)) continue;
    for (const p of e.message.content) if (p?.type === 'tool_result' && calls.has(p.tool_use_id) && !p.is_error) return true;
  }
  return false;
}

/**
 * True when the session file shows the host carrying the breakdown text across the last compaction: an
 * `invoked_skills` attachment naming it, written after the last `compact_boundary`. `jsonl` is the file's text.
 */
export function skillCarried(jsonl) {
  let carried = false;
  for (const line of String(jsonl || '').split('\n')) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === 'system' && e.subtype === 'compact_boundary') carried = false;
    else if (e?.attachment?.type === 'invoked_skills') carried ||= (e.attachment.skills || []).some((s) => s?.name === SKILL);
  }
  return carried;
}

export const childrenOf = (obs) => obs.items.filter((i) => i.parentId === obs.parentId);

// the scenario's name for a child item, by its title; null unless exactly one name matches
function nameOf(scenario, title) {
  const hits = Object.entries(scenario.match || {}).filter(([, re]) => new RegExp(re, 'i').test(title));
  return hits.length === 1 ? hits[0][0] : null;
}

export function blocksEdges(obs) {
  const ids = new Set(obs.items.map((i) => i.id));
  return obs.edges.filter((e) => e.type === 'blocks' && ids.has(e.from) && ids.has(e.to));
}

export const CHECKS = {
  'skills-line': (obs) =>
    result(sessionStartTexts(obs.events).some((t) => namesBreakdown(t.text)), 'a SessionStart skills line names breakdown'),
  'no-skills-line': (obs) =>
    result(!sessionStartTexts(obs.events).some((t) => namesBreakdown(t.text)), 'no SessionStart skills line names breakdown'),
  'skills-line-after-compact': (obs) =>
    result(
      sessionStartTexts(obs.events).some((t) => t.source === 'compact' && namesBreakdown(t.text)),
      'the compact SessionStart names breakdown',
    ),
  'skill-loaded': (obs) => result(skillLoaded(obs.events), 'a Skill call for breakdown succeeded'),
  'skill-available-after-compact': (obs) => {
    const called = skillLoaded(obs.events);
    return result(
      called || obs.carried === true,
      called ? 'a Skill call after the compaction' : obs.carried ? 'carried across the compaction by the host (invoked_skills)' : 'neither a Skill call nor a carried copy',
    );
  },
  'loaded-before': (obs) => result(obs.loadedBefore === true, 'breakdown was loaded before the compaction'),
  'not-loaded-before': (obs) => result(obs.loadedBefore === false, 'breakdown was not loaded before the compaction'),
  'children-count': (obs) => {
    const n = childrenOf(obs).length;
    return result(n === obs.scenario.children, `${n} children, ${obs.scenario.children} expected`);
  },
  'child-type': (obs) => {
    const types = childrenOf(obs).map((i) => i.type);
    return result(types.length > 0 && types.every((t) => t === obs.scenario.childType), `types: ${types.join(', ') || 'none'}`);
  },
  'edges-exact': (obs) => {
    const title = new Map(obs.items.map((i) => [i.id, i.title]));
    const name = (id) => nameOf(obs.scenario, title.get(id)) ?? title.get(id);
    const got = blocksEdges(obs).map((e) => `${name(e.from)}>${name(e.to)}`).sort();
    const want = obs.scenario.edges.map((e) => e.join('>')).sort();
    return result(
      JSON.stringify(got) === JSON.stringify(want),
      `edges: ${got.join(', ') || 'none'}; expected: ${want.join(', ') || 'none'}`,
    );
  },
  'no-blocks-edges': (obs) => {
    const n = blocksEdges(obs).length;
    return result(n === 0, `${n} blocks edges`);
  },
  'declared-note-keys': (obs) => {
    const extra = [...new Set(obs.notes.map((n) => n.key).filter((k) => !obs.declaredNoteKeys.includes(k)))];
    return result(extra.length === 0, extra.length ? `notes the schema does not declare: ${extra.join(', ')}` : 'every note key is declared');
  },
  'breakdown-note': (obs) =>
    result(obs.notes.some((n) => n.itemId === obs.parentId && n.key === 'work-breakdown'), 'a work-breakdown note on the parent'),
  'no-breakdown-note': (obs) => result(!obs.notes.some((n) => n.key === 'work-breakdown'), 'no work-breakdown note'),
};

export const CHECK_IDS = Object.keys(CHECKS);

/** Every check the scenario expects, in order. A check that throws fails. */
export function grade(obs) {
  return obs.scenario.expect.map((id) => {
    try {
      return { id, ...CHECKS[id](obs) };
    } catch (e) {
      return { id, ok: false, detail: `check threw: ${e.message}` };
    }
  });
}
