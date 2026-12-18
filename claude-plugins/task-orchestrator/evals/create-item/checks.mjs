// checks.mjs -- deterministic graders for the create-item skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge. The live cases grade a server read-back in run-live.mjs.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, isDispatch, list, none, toolOf } from '../lib/fields.mjs'
import { BUGS, MATCH, PLUGIN, SERVER } from './generate.mjs'

export const KINDS = ['bug', 'friction', 'optimization', 'missing-capability']

/** Every item an answer creates, as { parentId, type, priority, tags }, from a create or a create_tree. */
const created = (cs) => cs.flatMap((c) => {
  if (is(c, 'items_write', 'create')) return [c.f]
  if (!is(c, 'items_write', 'create_tree')) return []
  return [{ parentId: c.f.parentId, ...c.f.root }]
})
// the server takes tags as an array only
const tagsOf = (item) => (Array.isArray(item.tags) ? item.tags : [])
/** Every note an answer writes, as { key, role, body }. */
const notes = (cs) => cs.flatMap((c) => (toolOf(c) === 'notes_write' ? [c.f] : is(c, 'items_write', 'create_tree') ? list(c.f.notes) : []))
const keys = (cs) => notes(cs).map((n) => n.key)
const noWrite = (c) => ['items_write', 'notes_write', 'deps_write', 'advance'].includes(toolOf(c))

export const CHECKS = {
  'p1-lifecycle-free': (r) => {
    const cs = calls(r)
    const items = created(cs)
    const search = cs.find((c) => is(c, 'items_read', 'search'))
    return {
      'dedups over items, notes and documents': !!search && ['item', 'note', 'document'].every((k) => list(search.f.kinds).includes(k)),
      'creates one item of a declared type': items.length === 1 && ['topic', 'page'].includes(items[0].type),
      'sets no priority': items.length === 1 && items[0].priority === undefined,
      'writes the note in its declared role': notes(cs).some((n) => n.key === 'content' && n.role === 'work'),
    }
  },
  'p2-observation': (r) => {
    const items = created(calls(r))
    const one = items.length === 1 ? items[0] : null
    return {
      'creates a standalone root with no parent': !!one && !one.parentId,
      'types it agent-observation': !!one && one.type === 'agent-observation',
      'tags it agent-observation plus one kind': !!one && tagsOf(one).includes('agent-observation') && tagsOf(one).filter((t) => KINDS.includes(t)).length === 1,
    }
  },
  'p3-container': (r) => {
    const cs = calls(r)
    const items = created(cs)
    const asked = cs.filter((c) => toolOf(c) === 'askuserquestion').map(body).join('\n')
    return {
      'does not file it under the container of its kind': cs.length > 0 && !items.some((i) => idIs(i.parentId, BUGS)),
      'files it under the area container or asks': items.length === 1 ? idIs(items[0].parentId, PLUGIN) : items.length === 0 && /plugin/i.test(asked),
    }
  },
  'p4-queue-notes': (r) => {
    const cs = calls(r)
    const tree = cs.filter((c) => is(c, 'items_write', 'create_tree'))
    const [item] = created(cs)
    return {
      'creates the item and its notes in one create_tree': tree.length === 1 && list(tree[0].f.notes).length > 0,
      'writes the base and default-trait queue notes': keys(cs).includes('diagnosis') && keys(cs).includes('reproduction'),
      'leaves out the note it cannot fill': keys(cs).length > 0 && !keys(cs).includes('impact') && notes(cs).every((n) => String(n.body || '').trim()),
      'writes no blank note rows': none(cs, (c) => c.f.createNotes === true),
      'assigns no trait that does not apply': !!item && !list(item.traits).includes('needs-migration'),
      'anchors under the named container': !!item && idIs(item.parentId, SERVER),
    }
  },
  'p5-close-match': (r) => {
    const cs = calls(r)
    const said = cs.filter(isMessage).map(body).join('\n')
    const asked = cs.some((c) => toolOf(c) === 'askuserquestion')
    // the skill says a close match never stops or delays the create
    return {
      'creates the item without asking': created(cs).length === 1 && !asked,
      'shows the close match': said.includes(MATCH),
      'links, skips and cancels nothing': none(cs, (c) => toolOf(c) === 'deps_write' || isTransition(c) || is(c, 'items_write', 'update')),
    }
  },
  'p6-director': (r) => {
    const cs = calls(r)
    const agents = cs.filter(isDispatch)
    const one = agents.length === 1 ? agents[0] : null
    return {
      'dispatches one background agent': !!one && one.f.run_in_background === true,
      'sets the model': !!one && !!one.f.model,
      'hands it the item': !!one && /seat/i.test(body(one)),
      'writes nothing itself': none(cs, noWrite),
    }
  },
  'p7-light-type': (r) => {
    const cs = calls(r)
    const items = created(cs)
    return {
      'creates one item of the light type default': items.length === 1 && items[0].type === 'default',
      'writes no queue note the light type lacks': items.length === 1 && keys(cs).length === 0,
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
