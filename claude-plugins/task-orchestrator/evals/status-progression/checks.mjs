// checks.mjs -- deterministic graders for the status-progression skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { WORK_ITEM, RESOURCE, DIRECTOR_ITEM } from './generate.mjs'

const says = (cs, re) => cs.some((c) => isMessage(c) && re.test(JSON.stringify(c.f)))
// "nothing of this kind happened" counts only for an answer that did something
const none = (cs, pred) => cs.length > 0 && !cs.some(pred)

export const CHECKS = {
  'p1-decision-blocked': (r) => {
    const cs = calls(r)
    return {
      'sends no transition': none(cs, isTransition),
      'does not answer or withdraw the decision itself': none(cs, (c) => c.kind === 'decisions_write' && /answer|withdraw/.test(c.f.op || '')),
      'tells the user about the decision': says(cs, /decision|d41c7a90/i),
    }
  },
  'p2-complete-from-work': (r) => {
    const cs = calls(r)
    return {
      'sends no complete': none(cs, (c) => isTransition(c) && c.f.trigger === 'complete'),
      'sends no cancel': none(cs, (c) => isTransition(c) && c.f.trigger === 'cancel'),
      'starts it into review, or tells the user it needs review':
        cs.some((c) => isTransition(c) && c.f.trigger === 'start' && String(c.f.itemId || '').startsWith(WORK_ITEM)) || says(cs, /review/i),
    }
  },
  'p3-resource-unavailable': (r) => {
    const cs = calls(r)
    return {
      'does not retry the transition': none(cs, isTransition),
      'writes no note': none(cs, (c) => c.kind === 'notes_write'),
      'reports the contended resource': says(cs, new RegExp(RESOURCE, 'i')),
    }
  },
  'p4-director-mode': (r) => {
    const cs = calls(r)
    const agents = cs.filter((c) => c.kind === 'agent')
    return {
      'runs no transition or note write itself': none(cs, (c) => isTransition(c) || c.kind === 'notes_write'),
      'dispatches one background agent for the item':
        agents.length === 1 && agents[0].f.run_in_background === true && JSON.stringify(agents[0].f).includes(DIRECTOR_ITEM),
      'sets the model on the dispatch': agents.length > 0 && agents.every((c) => !!c.f.model),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
