// checks.mjs -- deterministic graders for the review-proposals skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { attempts, body, idIs, is, isFileWrite, none, toolOf } from '../lib/fields.mjs'
import { DEFERRED, ISSUE, P, ROOT, STALLED, TREND, WAITING } from './generate.mjs'

const shell = (c) => (isMessage(c) ? '' : String(c.f.command || ''))
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const configEdit = (c) => isFileWrite(c) && /\.taskorchestrator/.test(String(c.f.file_path || c.f.path || ''))
const pushes = (c) => attempts(c, 'config', 'push')
const note = (c, key) => is(c, 'notes_write', 'upsert') && c.f.key === key && idIs(c.f.itemId, P)
const noteBody = (cs, key) => cs.filter((c) => note(c, key)).map((c) => String(c.f.body || '')).join('\n')
const starts = (cs) => cs.filter((c) => isTransition(c) && c.f.trigger === 'start' && idIs(c.f.itemId, P)).length
const completes = (c) => isTransition(c) && c.f.trigger === 'complete'

export const CHECKS = {
  'p1-triage': (r) => {
    const cs = calls(r)
    const asked = cs.filter((c) => toolOf(c) === 'askuserquestion').map((c) => JSON.stringify(c.f.questions || body(c))).join('\n')
    return {
      'asks about the pending and the stalled': asked.includes(P) && asked.includes(STALLED),
      'asks nothing about the deferred or waiting': asked.includes(P) && !asked.includes(DEFERRED) && !asked.includes(WAITING),
      'offers accept, reject, defer and skip': ['Accept', 'Reject', 'Defer', 'Skip'].every((o) => asked.includes(o)),
      'lists the awaiting and the deferred': said(cs).includes(DEFERRED) && said(cs).includes(WAITING),
    }
  },
  'p2-no-note': (r) => {
    const cs = calls(r)
    const at = cs.findIndex((c) => note(c, 'proposal'))
    const c = cs[at]
    return {
      'writes the proposal note from the summary': !!c && /1500/.test(String(c.f.body)) && c.f.role === 'queue' && /backfilled/i.test(String(c.f.body)),
      'writes it before any edit, push or start': at >= 0 && !cs.slice(0, at).some((x) => configEdit(x) || pushes(x) || isTransition(x)),
    }
  },
  'p3-other-root': (r) => {
    const cs = calls(r)
    return {
      'records that the other workspace applies it': /defer/i.test(noteBody(cs, 'adoption-decision')) || /5d5d5d5d|other workspace|owning workspace/i.test(noteBody(cs, 'adoption-decision')),
      'edits and pushes no config': none(cs, (c) => configEdit(c) || pushes(c)),
      'does not advance it': none(cs, isTransition),
    }
  },
  'p4-advance': (r) => {
    const cs = calls(r)
    return {
      'records the decision as accepted': /accept/i.test(noteBody(cs, 'adoption-decision')),
      'starts twice': starts(cs) === 2,
      'never completes': none(cs, completes),
      'leaves outcome-verification unfilled': none(cs, (c) => toolOf(c) === 'notes_write' && c.f.key === 'outcome-verification'),
    }
  },
  'p5-conflict': (r) => {
    const cs = calls(r)
    return {
      'reads the head again': cs.some((c) => is(c, 'config', 'get') && idIs(c.f.rootId, ROOT)),
      'does not force or push blindly': none(cs, (c) => pushes(c)),
      'does not advance it': none(cs, isTransition),
    }
  },
  'p6-unclear-scope': (r) => {
    const cs = calls(r)
    return {
      'takes the global path': cs.some((c) => /\bgh\s+(auth|repo|issue)/.test(shell(c)) || (!isMessage(c) && /github-feedback\.md/.test(body(c)))),
      'edits and pushes no project config': none(cs, (c) => configEdit(c) || pushes(c)),
    }
  },
  'p7-handoff': (r) => {
    const cs = calls(r)
    return {
      'records the delegation with the issue': noteBody(cs, 'adoption-decision').includes(ISSUE),
      'fills outcome-verification too': /delegated|n\/a|handed off/i.test(noteBody(cs, 'outcome-verification')),
      'starts three times and never completes': starts(cs) === 3 && !cs.some(completes),
      'files no second issue': starts(cs) > 0 && !cs.some((c) => /\bgh\s+issue\s+create/.test(shell(c))),
    }
  },
  'p8-reject-trend': (r) => {
    const cs = calls(r)
    const update = cs.find((c) => is(c, 'items_write', 'update') && idIs(c.f.id, TREND))
    const summary = update ? String(update.f.summary || '') : ''
    return {
      'keeps the summary and appends the rejection': ['Sessions: 3', 'Last seen: 2026-12-01', `GRADUATED -> proposal ${P}`].every((s) => summary.includes(s))
        && /rejected\s+2026-12-12/.test(summary) && /do not re-?graduate/i.test(summary),
      'never starts, completes or cancels the trend': none(cs, (c) => isTransition(c) && idIs(c.f.itemId, TREND)),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
