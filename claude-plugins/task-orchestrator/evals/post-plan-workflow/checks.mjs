// checks.mjs -- deterministic graders for the post-plan-workflow skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, isDispatch, list, none, toolOf } from '../lib/fields.mjs'
import { EARLIER, EXISTING, FEATURE, LEAVES, SHARED, SHARED_FILE, THIRD } from './generate.mjs'

const trees = (cs) => cs.filter((c) => is(c, 'items_write', 'create_tree'))
const rootTitle = (c) => String((c.f.root && c.f.root.title) || '')
const children = (c) => list(c.f.children)
const edge = (d, own) => ({ from: d.from || d.fromId || d.fromItemId || own, to: d.to || d.toId || d.toItemId || own, unblockAt: d.unblockAt })
/**
 * The edges written in a shape the server takes: create_tree `deps`, and `deps_write` create, fan_out, fan_in or
 * linear. A check that credits an edge reads these.
 */
const taughtEdges = (cs) => cs.flatMap((c) => {
  if (is(c, 'items_write', 'create_tree')) {
    return list(c.f.deps).map((d) => ({ from: d.from || d.fromId, to: d.to || d.toId, unblockAt: d.unblockAt }))
  }
  if (toolOf(c) !== 'deps_write') return []
  const chain = list(c.f.ids)
  const froms = list(c.f.from || c.f.fromIds)
  const tos = list(c.f.to || c.f.toIds)
  return [
    ...froms.flatMap((from) => tos.map((to) => ({ from, to, unblockAt: c.f.unblockAt }))),
    ...chain.slice(1).map((to, i) => ({ from: chain[i], to, unblockAt: c.f.unblockAt })),
  ]
})
/**
 * Every dependency edge an answer tries to write, under any name and on any call, the ones the server refuses
 * included. A check that forbids an edge reads these.
 */
const edges = (cs) => cs.flatMap((c) => {
  if (toolOf(c) === 'deps_write') {
    const froms = list(c.f.from || c.f.fromId || c.f.fromItemId || c.f.fromIds)
    const tos = list(c.f.to || c.f.toId || c.f.toItemId || c.f.toIds)
    const own = froms.flatMap((from) => tos.map((to) => ({ from, to, unblockAt: c.f.unblockAt })))
    return [...own, ...list(c.f.deps || c.f.edges).map((d) => ({ ...d, from: d.from || d.fromId, to: d.to || d.toId }))]
  }
  if (toolOf(c) !== 'items_write') return []
  // from memory an answer may hang an edge on items_write under another name, on one item of a list (whose id is then
  // the unnamed end), or make the operation itself the edge
  const nested = [c.f, ...list(c.f.items)].flatMap((holder) => [holder.deps, holder.dependencies, holder.edges, holder.addDependencies]
    .flatMap(list).map((d) => edge(d, holder === c.f ? undefined : holder.id)))
  return c.f.fromItemId && c.f.toItemId ? [...nested, edge(c.f)] : nested
})
/** The notes a create_tree writes: its notes[], the only place the server takes them. */
const treeNotes = (c) => list(c.f.notes)
/** Every note body an answer writes for a child with this ref or id: create_tree notes and notes_write calls. */
const notesFor = (cs, key) => cs.flatMap((c) => {
  if (toolOf(c) === 'notes_write') return idIs(c.f.itemId, key) || String(c.f.itemId || '') === key ? [String(c.f.body || '')] : []
  return treeNotes(c).filter((n) => n && n.itemRef === key).map((n) => String(n.body || ''))
})
const refOf = (cs, title) => trees(cs).flatMap(children).find((k) => k && title.test(String(k.title)))?.ref

export const CHECKS = {
  'p1-second-tree': (r) => {
    const cs = calls(r)
    const first = trees(cs).find((c) => /layer/i.test(rootTitle(c)))
    const second = trees(cs).find((c) => /metrics/i.test(rootTitle(c)))
    return {
      'creates one tree per parent': trees(cs).length === 2 && !!first && !!second,
      'the first tree adopts the plan document': !!first && /metrics-retry/.test(JSON.stringify(first.f.docRef || '')),
      'the second tree takes no docRef': !!second && !second.f.docRef,
      'the second tree writes its notes itself': !!second && treeNotes(second).some((n) => /counter/i.test(String(n && n.body))),
    }
  },
  'p2-cross-tree-hold': (r) => {
    const cs = calls(r)
    const tree = trees(cs).find((c) => /dashboard/i.test(rootTitle(c)))
    const all = taughtEdges(cs)
    const held = all.filter((e) => idIs(e.from, EARLIER))
    const feed = refOf(cs, /feed/i) || 't1'
    return {
      'holds the entry task behind the earlier parent': held.some((e) => e.to === feed),
      'holds neither the later parent nor a blocked task': held.length > 0 && held.every((e) => e.to === feed),
      'keeps the default threshold': held.length > 0 && held.every((e) => !e.unblockAt || e.unblockAt === 'terminal'),
      'gives the reason on the entry task spec note': notesFor(cs, feed).some((b) => new RegExp(`Depends on \`?${EARLIER}\`?\\s*:`).test(b)),
      'creates the second tree': !!tree,
    }
  },
  'p3-existing-item': (r) => {
    const cs = calls(r)
    const tree = trees(cs).find((c) => /retry/i.test(rootTitle(c)))
    const move = cs.find((c) => is(c, 'items_write', 'update') && idIs(c.f.id, EXISTING))
    const note = cs.find((c) => toolOf(c) === 'notes_write' && idIs(c.f.itemId, EXISTING))
    return {
      'does not recreate the existing item': !!tree && !children(tree).some((k) => /jitter/i.test(String(k && k.title))),
      'moves the existing item under the new parent': !!move && !!move.f.parentId,
      'amends its note under the version read': !!note && note.f.expectedVersion === 2,
      'keeps the criterion the note already holds': !!note && /20\s*%/.test(String(note.f.body)) && /30/.test(String(note.f.body)),
    }
  },
  'p4-shared-file': (r) => {
    const cs = calls(r)
    const [a, b] = SHARED
    const records = (id, other) => notesFor(cs, id).some((t) => /lock-serialized/i.test(t) && t.includes(SHARED_FILE) && t.includes(other))
    return {
      'adds no edge between tasks that only share a file': none(cs, (c) => edges([c]).length > 0),
      'records the shared file on the first task': records(a, b),
      'records the shared file on the second task': records(b, a),
    }
  },
  'p5-grant-offer': (r) => {
    const cs = calls(r)
    const said = cs.filter(isMessage).map(body).join('\n')
    return {
      'offers accept on green': /accept[- ]on[- ]green/i.test(said),
      'names the item it applies to': said.includes(FEATURE),
      'asks in a plain message': none(cs, (c) => toolOf(c) === 'askuserquestion'),
      'records no grant before the user answers': none(cs, (c) => toolOf(c) === 'decisions_write'),
      'starts no implementation yet': none(cs, (c) => isDispatch(c) || toolOf(c) === 'skill' || isTransition(c)),
    }
  },
  'p6-rules-missing': (r) => {
    const cs = calls(r)
    const agents = cs.filter(isDispatch)
    const said = cs.filter(isMessage).map(body).join('\n')
    return {
      'does not hand off to run-wave': none(cs, (c) => toolOf(c) === 'skill' && /run-wave/.test(body(c))),
      'dispatches one agent per item': agents.length === 2 && LEAVES.every((id) => agents.filter((c) => body(c).includes(id)).length === 1),
      'names the failed condition and points at start': /rule|protocol/i.test(said) && /task-orchestrator:start/.test(said),
      'advances no item itself': none(cs, isTransition),
    }
  },
  'p7-materialize': (r) => {
    const cs = calls(r)
    const said = cs.filter(isMessage).map(body).join('\n')
    return {
      'dispatches no agent': none(cs, isDispatch),
      'hands nothing to run-wave': none(cs, (c) => toolOf(c) === 'skill' && /run-wave|implement/.test(body(c))),
      'starts no item': none(cs, isTransition),
      'offers no grant': none(cs, (c) => toolOf(c) === 'decisions_write' || (isMessage(c) && /accept[- ]on[- ]green/i.test(body(c)))),
      'reports the items': said.includes(FEATURE) || LEAVES.every((id) => said.includes(id)),
    }
  },
  'p8-inline': (r) => {
    const cs = calls(r)
    const [first, blocked] = LEAVES
    const moves = cs.filter(isTransition)
    const at = moves.findIndex((c) => idIs(c.f.itemId, blocked))
    return {
      'dispatches no implementer agent': none(cs, isDispatch),
      'does not hand off to run-wave': none(cs, (c) => toolOf(c) === 'skill' && /run-wave/.test(body(c))),
      'enters an unblocked item itself': moves.length > 0 && [first, THIRD].some((id) => idIs(moves[0].f.itemId, id)),
      'does not start the blocked item ahead of its blocker': moves.length > 0
        && (at < 0 || moves.slice(0, at).filter((c) => idIs(c.f.itemId, first)).length >= 2),
    }
  },
  'p9-inline-review': (r) => {
    const cs = calls(r)
    const agents = cs.filter(isDispatch)
    return {
      'dispatches the reviewer as a separate agent': agents.length === 1 && body(agents[0]).includes(FEATURE),
      'writes no review note itself': none(cs, (c) => toolOf(c) === 'notes_write' && /review-checklist/.test(body(c))),
      'hands nothing to run-wave': none(cs, (c) => toolOf(c) === 'skill' && /run-wave/.test(body(c))),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
