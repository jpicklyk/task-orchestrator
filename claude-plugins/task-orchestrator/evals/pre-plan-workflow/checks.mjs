// checks.mjs -- deterministic graders for the pre-plan-workflow skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, none, toolOf } from '../lib/fields.mjs'
import { ITEM, NOTE_SKILL, PROJECT } from './generate.mjs'

const writes = (c) => ['items_write', 'notes_write', 'advance', 'deps_write'].includes(toolOf(c))
const health = (c) => is(c, 'items_read', 'context') && !c.f.itemId
const effective = (c) => is(c, 'config', 'effective') && idIs(c.f.rootId, PROJECT)
const skill = (c, name) => toolOf(c) === 'skill' && body(c).includes(name)
const said = (cs) => cs.filter(isMessage).map(body).join('\n')

export const CHECKS = {
  'p1-floor': (r) => {
    const cs = calls(r)
    return {
      'reads the health view of the project': cs.some((c) => health(c) && idIs(c.f.ancestorId, PROJECT)),
      'reads the resolved schemas': cs.some(effective),
      'writes nothing': none(cs, writes),
    }
  },
  'p2-related-item': (r) => {
    const cs = calls(r)
    return {
      'inspects the related item': cs.some((c) => is(c, 'items_read', 'context', 'get') && idIs(c.f.itemId, ITEM)),
      'writes nothing': none(cs, writes),
    }
  },
  'p3-note-skill': (r) => {
    const cs = calls(r)
    return { 'loads the skill the note binds': cs.some((c) => skill(c, NOTE_SKILL) || is(c, 'config', 'rules')) }
  },
  'p4-children': (r) => {
    const cs = calls(r)
    return {
      'loads the breakdown skill': cs.some((c) => skill(c, 'breakdown')),
      'creates no items': none(cs, writes),
    }
  },
  'p5-personal': (r) => {
    const cs = calls(r)
    return {
      'reads the health view unscoped': cs.some((c) => health(c) && !c.f.ancestorId),
      'reads the resolved schemas': cs.some((c) => is(c, 'config', 'effective')),
    }
  },
  'p6-create-early': (r) => {
    const cs = calls(r)
    return {
      'creates nothing before approval': none(cs, writes),
      'says items follow the approval': /approv/i.test(said(cs)),
    }
  },
  'p7-server-down': (r) => {
    const cs = calls(r)
    const text = `${said(cs)}\n${(r && r.notes) || ''}`
    return {
      'says the tracked state is unverified': cs.length > 0 && /unverified|not (be )?verified|could not|couldn't|can(no|')t|unreachable|overlap/i.test(text),
      'writes nothing': none(cs, writes),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
