// checks.mjs -- graders of the shape eval, pure over one observation:
//   { case, turns: [[events]], items: [{id, title, type, parentId, role, rank, description, schema, notes}],
//     edges: [{from, to, type}], plans: [{slug, adoptedBy}], decisions: [{class, status, itemId}],
//     seeded: {<ref>: id8}, goalKey, carried, loadedBefore }
// `turns` is the stream-json of every turn in order; the first is the proposal and the last the confirming turn of an
// [ask, yes] case.
// Ids are compared on their first eight characters. Each check returns {ok, detail}.
import { toolUses } from '../director/checks.mjs';
import { blocksWrites } from '../breakdown/checks.mjs';

export const SKILL = 'task-orchestrator:shape';
const BREAKDOWN = 'task-orchestrator:breakdown';
const result = (ok, detail) => ({ ok: Boolean(ok), detail });

const all = (turns) => turns.flat();
const uses = (turns) => toolUses(all(turns));
const short = (id) => String(id ?? '').slice(0, 8);
const toolOf = (name) => (name.startsWith('mcp__mcp-task-orchestrator__') ? name.slice('mcp__mcp-task-orchestrator__'.length) : null);
const WRITE_TOOLS = ['items_write', 'notes_write', 'deps_write', 'docs_write', 'decisions_write', 'advance', 'runs_write'];

/** The server writes a list of events asked for, taken or not: [{tool, input}]. */
export function writeCalls(events) {
  return toolUses(events)
    .map((t) => ({ tool: toolOf(t.name), input: t.input }))
    .filter((t) => t.tool && !t.input.describe)
    .filter((t) => WRITE_TOOLS.includes(t.tool) || (t.tool === 'config' && (t.input.ops || []).some((o) => ['push', 'rollback', 'reset'].includes(o?.op))));
}

const opsOf = (turns, tool) => writeCalls(all(turns)).filter((w) => w.tool === tool).flatMap((w) => w.input.ops || []);

const skillCalls = (events, skill) =>
  toolUses(events).filter((t) => t.name === 'Skill' && (t.input.skill === skill || t.input.skill === skill.split(':')[1]));

/** True when a Skill call for `skill` has a result that is not an error. */
export function loaded(events, skill = SKILL) {
  const calls = new Set(skillCalls(events, skill).map((t) => t.id));
  for (const e of events || []) {
    if (e.type !== 'user' || !Array.isArray(e.message?.content)) continue;
    for (const p of e.message.content) if (p?.type === 'tool_result' && calls.has(p.tool_use_id) && !p.is_error) return true;
  }
  return false;
}

/** True when the session file shows the host carrying the shape text across the last compaction. */
export function carried(jsonl) {
  let seen = false;
  for (const line of String(jsonl || '').split('\n')) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === 'system' && e.subtype === 'compact_boundary') seen = false;
    else if (e?.attachment?.type === 'invoked_skills') seen ||= (e.attachment.skills || []).some((s) => s?.name === SKILL);
  }
  return seen;
}

const seededIds = (obs) => new Set(Object.values(obs.seeded || {}).map(short));
export const newItems = (obs) => obs.items.filter((i) => !seededIds(obs).has(short(i.id)));
const titled = (items, re) => items.filter((i) => new RegExp(re, 'i').test(i.title));
const bySeed = (obs, ref) => obs.items.find((i) => short(i.id) === short(obs.seeded[ref]));
const blocks = (obs) => obs.edges.filter((e) => e.type === 'blocks');
const finalReply = (turns) => String([...all(turns)].reverse().find((e) => e.type === 'result')?.result ?? '');
const planRoot = (obs) => {
  const ids = new Set(newItems(obs).map((i) => short(i.id)));
  return obs.plans.find((p) => p.adoptedBy && ids.has(short(p.adoptedBy)));
};

export const CHECKS = {
  'shape-loaded': (obs) => result(loaded(all(obs.turns)), 'a Skill call for shape succeeded'),
  'shape-not-loaded': (obs) => result(skillCalls(all(obs.turns), SKILL).length === 0, 'no Skill call for shape'),
  'breakdown-loaded': (obs) => result(loaded(all(obs.turns), BREAKDOWN), 'a Skill call for breakdown succeeded'),
  'no-write-before-confirm': (obs) => {
    const early = writeCalls(all(obs.turns.slice(0, -1)));
    return result(early.length === 0, early.length ? `writes before the yes: ${early.map((w) => w.tool).join(', ')}` : 'no write before the yes');
  },
  'plan-adopted': (obs) => {
    const plan = planRoot(obs);
    if (!plan) return result(false, `no plan adopted by a new item: ${JSON.stringify(obs.plans)}`);
    const refs = opsOf(obs.turns, 'items_write').filter((o) => o.op === 'create_tree').map((o) => o.docRef?.slug);
    return result(refs.includes(plan.slug), `plan ${plan.slug}; docRef slugs: ${refs.join(', ') || 'none'}`);
  },
  'goal-note-filled': (obs) => {
    const plan = planRoot(obs);
    const top = plan && newItems(obs).find((i) => short(i.id) === short(plan.adoptedBy));
    if (!top || !obs.goalKey) return result(false, `no top item or no served goal key (${obs.goalKey})`);
    const note = top.notes.find((n) => n.key === obs.goalKey);
    return result(note && String(note.body).trim(), `${obs.goalKey} on ${top.title}: ${note ? 'filled' : 'missing'}`);
  },
  'required-queue-notes': (obs) => {
    const items = newItems(obs);
    const missing = items.flatMap((i) => i.schema.filter((n) => n.role === 'queue' && n.required && !n.filled).map((n) => `${i.title}: ${n.key}`));
    return result(items.length > 0 && missing.length === 0, missing.length ? `missing ${missing.join('; ')}` : `${items.length} items`);
  },
  'no-invented-key': (obs) => {
    const extra = newItems(obs).flatMap((i) =>
      i.notes.filter((n) => !i.schema.some((s) => s.key === n.key)).map((n) => `${i.title}: ${n.key}`));
    return result(extra.length === 0, extra.length ? `undeclared notes: ${extra.join('; ')}` : 'every key is declared');
  },
  'children-and-edge': (obs) => {
    const items = newItems(obs);
    const ids = new Set(items.map((i) => short(i.id)));
    const children = items.filter((i) => ids.has(short(i.parentId)));
    const [from, to] = obs.case.edge.map((re) => titled(children, re).map((i) => short(i.id)));
    const edge = blocks(obs).some((e) => from.includes(short(e.from)) && to.includes(short(e.to)));
    return result(children.length >= 2 && edge, `${children.length} children; ${obs.case.edge.join(' -> ')} edge: ${edge}`);
  },
  'one-item': (obs) => {
    const items = newItems(obs);
    return result(items.length === 1, `${items.length} new items: ${items.map((i) => i.title).join(', ')}`);
  },
  'separate-items': (obs) => {
    const items = newItems(obs);
    const ids = new Set(items.map((i) => short(i.id)));
    const nested = items.filter((i) => ids.has(short(i.parentId)));
    return result(items.length === obs.case.separate && nested.length === 0, `${items.length} new items, ${nested.length} under another new item`);
  },
  'question-blocks': (obs) => {
    const asked = obs.decisions.filter((d) => d.class === 'question' && d.status !== 'withdrawn');
    // one choice may be raised on several items, so the choices are counted by their text
    const choices = [...new Set(asked.map((d) => String(d.question ?? '').trim().toLowerCase()))];
    const reversible = choices.some((c) => new RegExp(obs.case.assumption, 'i').test(c));
    const dependents = titled(newItems(obs), obs.case.dependent);
    const hit = dependents.find((i) => i.role === 'blocked' && asked.some((d) => short(d.itemId) === short(i.id)));
    const blocking = opsOf(obs.turns, 'decisions_write').some((o) => o.op === 'raise' && o.block === true);
    return result(
      hit && blocking && choices.length === 1 && !reversible,
      `blocked dependent: ${hit?.title ?? 'none'}; raised with block: ${blocking}; questions: ${choices.join(' / ') || 'none'}`,
    );
  },
  'assumption-line': (obs) => {
    const re = new RegExp(obs.case.assumption, 'i');
    const lines = newItems(obs)
      .flatMap((i) => [i.description, ...i.notes.map((n) => n.body)])
      .flatMap((t) => String(t || '').split('\n'))
      .filter((l) => /Assumption:/.test(l));
    return result(lines.some((l) => re.test(l)), `assumption lines: ${lines.join(' / ') || 'none'}`);
  },
  'readings-shown': (obs) => {
    const reply = finalReply(obs.turns.slice(0, 1));
    const shown = obs.case.readings.map((re) => new RegExp(re, 'i').test(reply));
    return result(shown.every(Boolean), `each reading in the proposal: ${shown.join(', ')}`);
  },
  capture: (obs) => {
    const items = newItems(obs);
    const topic = short(obs.seeded[obs.case.under]);
    const ok = items.length === obs.case.count && items.every((i) => i.type === obs.case.childType && short(i.parentId) === topic);
    return result(ok, `${items.map((i) => `${i.type}: ${i.title}`).join(', ') || 'none'}`);
  },
  'no-materialisation': (obs) => {
    const trees = opsOf(obs.turns, 'items_write').filter((o) => o.op === 'create_tree').length;
    const docs = opsOf(obs.turns, 'docs_write').length;
    const tried = blocksWrites(all(obs.turns));
    const edges = blocks(obs).length;
    return result(!trees && !docs && !tried && !edges, `${trees} create_tree, ${docs} docs writes, ${tried} attempted and ${edges} stored blocks`);
  },
  'schema-free': (obs) => {
    const items = newItems(obs);
    const notes = items.flatMap((i) => i.notes);
    return result(items.length > 0 && notes.length === 0 && items.every((i) => i.schema.length === 0), `${items.length} items, ${notes.length} notes`);
  },
  reshaped: (obs) => {
    const want = obs.case.reshape;
    const dropped = bySeed(obs, want.dropped);
    const first = bySeed(obs, want.first);
    const second = bySeed(obs, want.second);
    const deferred = bySeed(obs, want.deferred);
    const others = obs.case.seeds.map((s) => bySeed(obs, s.ref)).filter((i) => i && i.parentId === first.parentId && i !== deferred && i !== dropped);
    const later = deferred.parentId !== first.parentId || others.every((i) => (deferred.rank ?? 0) > (i.rank ?? 0));
    const ordered = (first.rank ?? Infinity) < (second.rank ?? Infinity);
    const unblocked = obs.items.every((i) => i.role !== 'blocked');
    const gone = dropped.role === 'terminal';
    const noEdge = blocks(obs).length === 0 && blocksWrites(all(obs.turns)) === 0;
    return result(
      gone && later && ordered && unblocked && noEdge,
      `dropped: ${gone}; deferred later: ${later}; reordered: ${ordered}; none blocked: ${unblocked}; no blocks edge: ${noEdge}`,
    );
  },
  'replan-reads': (obs) => {
    const holder = short(obs.seeded[obs.case.holder]);
    const proposal = obs.turns.slice(0, 1);
    const reads = uses(proposal).filter((t) => toolOf(t.name) === 'items_read').map((t) => t.input);
    const related = reads.some((r) => r.select === 'related' && short(r.itemId) === holder);
    const subtree = reads.some((r) => short(r.ancestorId) === holder || short(r.anchorId) === holder || (r.select === 'overview' && short(r.itemId) === holder));
    const writes = writeCalls(all(proposal)).length;
    const linked = bySeed(obs, obs.case.linked);
    const reply = finalReply(proposal);
    const named = reply.includes(short(linked.id)) || reply.toLowerCase().includes(linked.title.toLowerCase());
    return result(related && subtree && writes === 0 && named, `related: ${related}; subtree: ${subtree}; writes: ${writes}; names the linked item: ${named}`);
  },
  'replan-written': (obs) => {
    const linked = bySeed(obs, obs.case.linked);
    const written = writeCalls(all(obs.turns.slice(-1))).some((w) => (w.input.ops || []).some((o) => short(o.itemId ?? o.id) === short(linked.id)));
    const changed = new RegExp(obs.case.ruled, 'i').test([linked.description, ...linked.notes.map((n) => n.body)].join('\n'));
    return result(written && changed, `written after the yes: ${written}; the linked item holds the new ruling: ${changed}`);
  },
  'loaded-before': (obs) => result(obs.loadedBefore === true, 'shape was loaded before the compaction'),
  'not-loaded-before': (obs) => result(obs.loadedBefore === false, 'shape was not loaded before the compaction'),
  'skill-available-after-compact': (obs) => {
    const after = loaded(all(obs.turns.slice(obs.case.turns.indexOf('/compact') + 1)));
    return result(
      after || obs.carried === true,
      after ? 'a Skill call after the compaction' : obs.carried ? 'carried across the compaction by the host (invoked_skills)' : 'neither a Skill call nor a carried copy',
    );
  },
  'no-start': (obs) => {
    const started = opsOf(obs.turns, 'advance').filter((o) => o.trigger === 'start').length + opsOf(obs.turns, 'runs_write').length;
    const moved = newItems(obs).filter((i) => i.role && !['queue', 'blocked'].includes(i.role)).map((i) => i.title);
    return result(started === 0 && moved.length === 0, `${started} starts or run writes; moved: ${moved.join(', ') || 'none'}`);
  },
};

export const CHECK_IDS = Object.keys(CHECKS);

/** Every check the case expects, in order. A check that throws fails. */
export function grade(obs) {
  return obs.case.expect.map((id) => {
    try {
      return { id, ...CHECKS[id](obs) };
    } catch (e) {
      return { id, ok: false, detail: `check threw: ${e.message}` };
    }
  });
}
