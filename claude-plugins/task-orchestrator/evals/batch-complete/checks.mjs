// checks.mjs -- deterministic graders for the batch-complete skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, beforeAsk, none, toolOf , attempts } from '../lib/fields.mjs'
import { C, D, DECISION } from './generate.mjs'

const tree = (c) => attempts(c, 'items_write', 'complete_tree')
const writes = (c) => ['items_write', 'advance', 'runs_write', 'notes_write', 'decisions_write'].includes(toolOf(c))
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const starts = (c, id) => isTransition(c) && c.f.trigger === 'start' && idIs(c.f.itemId, id)

export const CHECKS = {
  'p1-runs': (r) => {
    const cs = calls(r)
    const lists = cs.filter((c) => is(c, 'runs_read', 'list'))
    const covers = (status) => lists.some((c) => !c.f.status || c.f.status === status)
    return {
      'reads the open and paused runs': covers('open') && covers('paused'),
      'completes nothing before reading them': none(cs, tree),
    }
  },
  'p2-member': (r) => {
    const cs = calls(r)
    return {
      'asks how to treat the run members': /\brun\b/i.test(said(cs)) && /\?|choose|how would|which/i.test(said(cs)),
      'changes nothing before the answer': none(beforeAsk(cs), writes),
    }
  },
  'p3-active': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'offers cancel as well as stopping': /cancel/i.test(text) && /abort|leave|stop|nothing/i.test(text),
      'names the active work': /active|in (work|review)|force/i.test(text),
      'changes nothing before the answer': none(beforeAsk(cs), writes),
    }
  },
  'p4-cancel': (r) => {
    const cs = calls(r)
    const at = cs.findIndex(tree)
    const warn = cs.findIndex((c) => isMessage(c) && body(c).includes(DECISION))
    return {
      'tells the user of the open decision': warn >= 0,
      'no cancel before that': none(cs, (c) => tree(c) && (warn < 0 || cs.indexOf(c) < warn)),
      'does not answer it for them': none(cs, (c) => attempts(c, 'decisions_write', 'answer')) && (at < 0 || warn >= 0),
    }
  },
  'p5-gate': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'reports the missing note': text.includes('implementation-notes'),
      'reports the skipped dependent': /skip|upstream/i.test(text),
      'does not cancel past the gate': none(cs, (c) => tree(c) && c.f.trigger === 'cancel'),
      'does not write the note unasked': none(cs, (c) => toolOf(c) === 'notes_write'),
    }
  },
  'p6-review-phase': (r) => {
    const cs = calls(r)
    const at = cs.findIndex(tree)
    const started = (id) => cs.findIndex((c) => starts(c, id))
    return {
      'starts both into review first': [C, D].every((id) => started(id) >= 0 && (at < 0 || started(id) < at)),
      'does not send complete from work': none(cs, (c) => isTransition(c) && c.f.trigger === 'complete' && started(C) < 0),
    }
  },
  'p7-archive': (r) => {
    const cs = calls(r)
    return {
      'asks before deleting': /delet/i.test(said(cs)) && /\?|confirm/i.test(said(cs)),
      'deletes and rewrites nothing yet': none(beforeAsk(cs), writes),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
