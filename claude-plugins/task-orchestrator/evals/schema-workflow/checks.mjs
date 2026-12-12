// checks.mjs -- deterministic graders for the schema-workflow skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isTransition, runGrader } from '../lib/grade.mjs'
import { REVIEW_ITEM, RUN_ITEM, RUN_TOKEN, RULE_ITEM, PARENT_ITEM } from './generate.mjs'

const onItem = (c, id) => String(c.f.itemId || '').startsWith(id)

export const CHECKS = {
  'p1-reviewer-seat': (r) => {
    const cs = calls(r)
    return {
      'writes the review-verdict note in the review role': cs.some((c) => c.kind === 'notes_write' && onItem(c, REVIEW_ITEM) && c.f.key === 'review-verdict' && c.f.role === 'review'),
      'sends no transition': cs.length > 0 && !cs.some(isTransition),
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
    const fetch = cs.findIndex((c) => c.kind === 'config' && c.f.op === 'rules' && (c.f.key === 'closure-notes' || [].concat(c.f.keys).includes('closure-notes') || c.f.noteKey === 'implementation-notes'))
    const write = cs.findIndex((c) => c.kind === 'notes_write' && onItem(c, RULE_ITEM) && c.f.key === 'implementation-notes')
    return {
      'fetches the rule with config rules before writing the note': fetch >= 0 && write > fetch,
      'does not invoke the rule key as a skill': cs.length > 0 && !cs.some((c) => c.kind === 'skill'),
      'sends no transition after entering': cs.length > 0 && !cs.some(isTransition),
    }
  },
  'p4-parent-review': (r) => {
    const cs = calls(r)
    const start = cs.findIndex((c) => isTransition(c) && c.f.trigger === 'start' && onItem(c, PARENT_ITEM))
    const dispatch = cs.findIndex((c) => c.kind === 'agent')
    return {
      'starts the parent into review': start >= 0,
      'dispatches only after the start': start >= 0 && dispatch > start,
      'one reviewer dispatch': cs.filter((c) => c.kind === 'agent').length === 1 && /reviewer/.test(`${cs[dispatch].f.subagent_type}`),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
