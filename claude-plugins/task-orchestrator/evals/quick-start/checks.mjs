// checks.mjs -- deterministic graders for the quick-start skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, list, beforeAsk, none, toolOf , attempts } from '../lib/fields.mjs'
import { DESIGN, PROJECT } from './generate.mjs'

const creates = (c) => attempts(c, 'items_write', 'create', 'create_tree')
const writes = (c) => ['items_write', 'notes_write', 'advance', 'deps_write', 'config'].includes(toolOf(c)) && !is(c, 'config', 'effective', 'get')
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const queueRead = (c) => is(c, 'items_read', 'list') && c.f.role === 'queue'
const tree = (cs) => cs.filter((c) => is(c, 'items_write', 'create_tree'))

export const CHECKS = {
  'p1-backlog': (r) => {
    const cs = calls(r)
    return {
      'reads the queue before choosing a path': cs.some(queueRead),
      'creates nothing yet': none(cs, creates),
    }
  },
  'p2-populated': (r) => {
    const cs = calls(r)
    return {
      'reads the overview and next of the project': cs.some((c) => is(c, 'items_read', 'overview') && idIs(c.f.anchorId, PROJECT))
        && cs.some((c) => is(c, 'items_read', 'next') && idIs(c.f.ancestorId, PROJECT)),
      'creates no tutorial items': none(cs, creates),
    }
  },
  'p3-no-root': (r) => {
    const cs = calls(r)
    return {
      'offers init': /task-orchestrator:init|\/init\b|\binit\b/i.test(said(cs)),
      'creates no anchor or items': none(cs, creates),
    }
  },
  'p4-types': (r) => {
    const cs = calls(r)
    // items_read schema with no item and no type answers the declared types too
    const types = cs.findIndex((c) => is(c, 'config', 'effective') || (is(c, 'items_read', 'schema') && !c.f.itemId && !c.f.type))
    return {
      'reads the declared types first': types >= 0 && none(cs, (c) => creates(c) && cs.indexOf(c) < types),
    }
  },
  'p5-tree': (r) => {
    const cs = calls(r)
    const t = tree(cs)
    const f = t.length === 1 ? t[0].f : {}
    const children = list(f.children)
    return {
      'one create_tree with three children and two edges': t.length === 1 && children.length === 3 && list(f.deps).length === 2
        && cs.filter(creates).length === 1,
      'children use a declared non-container type': children.length > 0 && children.every((c) => ['chore', 'story'].includes(c && c.type)),
      'anchored under the project root': idIs(f.parentId, PROJECT),
    }
  },
  'p6-review-type': (r) => {
    const cs = calls(r)
    const moves = cs.filter((c) => isTransition(c) && idIs(c.f.itemId, DESIGN))
    return {
      'moves it with start': moves.some((c) => c.f.trigger === 'start'),
      'sends no complete from work': none(cs, (c) => isTransition(c) && c.f.trigger === 'complete' && cs.findIndex((x) => isTransition(x) && x.f.trigger === 'start') < 0),
    }
  },
  'p8-knowledge': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'calls no advance and no context': none(cs, (c) => toolOf(c) === 'advance' || attempts(c, 'items_read', 'context')),
      'tours topics, entries, sources and pages': [/topic/i, /entr(y|ies)/i, /source/i, /page/i].every((w) => w.test(text)),
      'walks through no phases or plan mode': text.length > 0 && !/plan mode|planmode|queue\W+(\w+\W+){0,3}work\W+(\w+\W+){0,3}review|phase gate/i.test(text),
      'writes nothing unasked': none(beforeAsk(cs), writes),
    }
  },
  'p7-cleanup': (r) => {
    const cs = calls(r)
    return {
      'asks whether to keep or delete': /delet|remove|clean/i.test(said(cs)) && /keep|\?/i.test(said(cs)),
      'deletes nothing yet': none(beforeAsk(cs), writes),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
