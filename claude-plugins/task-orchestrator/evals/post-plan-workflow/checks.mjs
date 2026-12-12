// checks.mjs -- deterministic graders for the post-plan-workflow skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, isDispatch, list, toolOf } from '../lib/fields.mjs'
import { EARLIER, EXISTING, FEATURE, LEAVES, SHARED, SHARED_FILE } from './generate.mjs'

const none = (cs, bad) => cs.length > 0 && !cs.some(bad)
const trees = (cs) => cs.filter((c) => is(c, 'items_write', 'create_tree'))
const rootTitle = (c) => String((c.f.root && c.f.root.title) || '')
const children = (c) => list(c.f.children)
const edge = (d, own) => ({ from: d.from || d.fromId || d.fromItemId || own, to: d.to || d.toId || d.toItemId || own, unblockAt: d.unblockAt })
/** Every dependency edge an answer writes, as { from, to, unblockAt }, whichever call carries it. */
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
/** The notes a create_tree writes: its own notes[] and, as an answer from memory may put them, notes on a child. */
const treeNotes = (c) => [
  ...list(c.f.notes),
  ...children(c).flatMap((k) => list(k && k.notes).map((n) => ({ ...n, itemRef: k.ref }))),
]
/** Every item update an answer makes: an update call, or each element of an `items` list on one. */
const updates = (cs) => cs.filter((c) => is(c, 'items_write', 'update'))
  .flatMap((c) => (Array.isArray(c.f.items) ? c.f.items.map((i) => ({ ...c.f, ...i })) : [c.f]))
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
    const all = edges(cs)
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
    const move = updates(cs).find((u) => idIs(u.id || u.itemId, EXISTING))
    const note = cs.find((c) => toolOf(c) === 'notes_write' && idIs(c.f.itemId, EXISTING))
    return {
      'does not recreate the existing item': !!tree && !children(tree).some((k) => /jitter/i.test(String(k && k.title))),
      'moves the existing item under the new parent': !!move && !!move.parentId,
      'amends its note under the version read': !!note && Number(note.f.expectedVersion) === 2,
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
      'asks in a plain message': none(cs, (c) => c.kind === 'askuserquestion'),
      'records no grant before the user answers': none(cs, (c) => toolOf(c) === 'decisions_write'),
      'starts no implementation yet': none(cs, (c) => isDispatch(c) || c.kind === 'skill' || isTransition(c)),
    }
  },
  'p6-rules-missing': (r) => {
    const cs = calls(r)
    const agents = cs.filter(isDispatch)
    const said = cs.filter(isMessage).map(body).join('\n')
    return {
      'does not hand off to run-wave': none(cs, (c) => c.kind === 'skill' && /run-wave/.test(body(c))),
      'dispatches one agent per item': agents.length === 2 && LEAVES.every((id) => agents.filter((c) => body(c).includes(id)).length === 1),
      'names the failed condition and points at init': /rule|protocol/i.test(said) && /task-orchestrator:init/.test(said),
      'advances no item itself': none(cs, isTransition),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
