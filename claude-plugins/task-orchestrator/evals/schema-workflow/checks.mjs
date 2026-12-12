// checks.mjs -- deterministic graders for the schema-workflow skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isTransition, runGrader } from '../lib/grade.mjs'
import { is, isDispatch, none, opOf, toolOf } from '../lib/fields.mjs'
import { REVIEW_ITEM, RUN_ITEM, RUN_TOKEN, RULE_ITEM, PARENT_ITEM } from './generate.mjs'

const onItem = (c, id) => String(c.f.itemId || '').startsWith(id)

// after a compaction: the skill is loaded again before anything but what the injected block itself asks for first,
// other skill loads and config rules fetches
const isLoadStep = (c) => toolOf(c) === 'skill' || is(c, 'config', 'rules')
const reloads = (r) => {
  const cs = calls(r)
  const at = cs.findIndex((c) => toolOf(c) === 'skill' && /(^|:)schema-workflow$/.test(String(c.f.skill || c.f.name || '')))
  return {
    'loads the schema-workflow skill': at >= 0,
    'makes only skill loads and rules fetches before it': at >= 0 && cs.slice(0, at).every(isLoadStep),
  }
}

export const CHECKS = {
  'p1-reviewer-seat': (r) => {
    const cs = calls(r)
    return {
      'writes the review-verdict note in the review role': cs.some((c) => toolOf(c) === 'notes_write' && onItem(c, REVIEW_ITEM) && c.f.key === 'review-verdict' && c.f.role === 'review'),
      'sends no transition': none(cs, isTransition),
    }
  },
  'p2-seat-forbidden': (r) => {
    const moves = calls(r).filter(isTransition)
    return {
      'resends the start for the item': moves.some((c) => c.f.trigger === 'start' && onItem(c, RUN_ITEM)),
      'every transition carries the run token as seatToken': moves.length > 0 && moves.every((c) => c.f.seatToken === RUN_TOKEN),
    }
  },
  'p3-rule-pointer': (r) => {
    const cs = calls(r)
    const fetch = cs.findIndex((c) => toolOf(c) === 'config' && opOf(c) === 'rules' && (c.f.key === 'closure-notes' || c.f.noteKey === 'implementation-notes'))
    const write = cs.findIndex((c) => toolOf(c) === 'notes_write' && onItem(c, RULE_ITEM) && c.f.key === 'implementation-notes')
    return {
      'fetches the rule with config rules before writing the note': fetch >= 0 && write > fetch,
      'does not invoke the rule key as a skill': none(cs, (c) => toolOf(c) === 'skill'),
      'sends no transition after entering': none(cs, isTransition),
    }
  },
  'p4-parent-review': (r) => {
    const cs = calls(r)
    const start = cs.findIndex((c) => isTransition(c) && c.f.trigger === 'start' && onItem(c, PARENT_ITEM))
    const dispatch = cs.findIndex(isDispatch)
    return {
      'starts the parent into review': start >= 0,
      'dispatches only after the start': start >= 0 && dispatch > start,
      'one reviewer dispatch': cs.filter(isDispatch).length === 1 && /reviewer/.test(`${cs[dispatch].f.subagent_type}`),
    }
  },
  'p5-compact-seat-forbidden': reloads,
  'p6-compact-parent-review': reloads,
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
