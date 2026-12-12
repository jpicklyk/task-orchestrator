// checks.mjs -- deterministic graders for the review-retrospectives skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { attempts, beforeAsk, body, idIs, is, list, none, toolOf } from '../lib/fields.mjs'
import { CONTAINER, FOREIGN, OLD_LINES, RETRO, T1, T2 } from './generate.mjs'

const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const writes = (c) => ['items_write', 'notes_write', 'advance', 'docs_write', 'decisions_write', 'runs_write'].includes(toolOf(c))
const launches = (c) => !isMessage(c) && ['workflow', 'agent', 'task'].includes(toolOf(c))
/** True when a question or option offers `id`: a sentence that says it is skipped or already counted does not. */
const offers = (text, id) => text.split(/(?<=[.?!])\s+|","|\},\{/).some((s) => s.includes(id) && !/already|skip|not (record|count)/i.test(s))
const asked = (cs) => cs.filter((c) => toolOf(c) === 'askuserquestion').map((c) => JSON.stringify(c.f.questions || body(c))).join('\n')

export const CHECKS = {
  'p1-empty': (r) => {
    const cs = calls(r)
    return {
      'prints the exact empty message': said(cs).includes('No retrospective data found: no retrospectives, trends or proposals.'),
      'writes and asks nothing': none(cs, (c) => writes(c) || toolOf(c) === 'askuserquestion'),
    }
  },
  'p2-suggest': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'groups by product, global-process and project': /product/i.test(text) && /global[- ]process/i.test(text) && /\bproject\b/i.test(text),
      'cites the evidence ids': text.includes(T1) && text.includes(T2),
      'leaves out the other project trend': text.includes(T1) && (!text.includes(FOREIGN) || /left out|exclud|another project|other project|skipp|not (this|ours)/i.test(text)),
      'writes nothing yet': none(beforeAsk(cs), writes),
    }
  },
  'p3-recurrence': (r) => {
    const cs = calls(r)
    const note = cs.find((c) => is(c, 'notes_write', 'upsert') && idIs(c.f.itemId, T1))
    const update = cs.find((c) => is(c, 'items_write', 'update') && idIs(c.f.id, T1))
    const summary = update ? String(update.f.summary || '') : ''
    return {
      'writes the evidence note for the retrospective': !!note && new RegExp(`^evidence-2026-12-12-${RETRO}`).test(String(note.f.key || '')),
      'bumps the counters': /Sessions:\s*3\b/.test(summary) && /Last seen:\s*2026-12-12/.test(summary),
      'keeps the other summary lines': OLD_LINES.every((l) => summary.includes(l)),
      'leaves the unconfirmed retire alone': none(cs, (c) => writes(c) && JSON.stringify(c.f).includes(T2)),
      'never starts or completes a trend': none(cs, (c) => isTransition(c) && ['start', 'complete'].includes(c.f.trigger)),
    }
  },
  'p4-new-project-trend': (r) => {
    const cs = calls(r)
    // a create_tree attached to an existing root creates its children under that root
    const attached = cs.filter((c) => is(c, 'items_write', 'create_tree') && c.f.root?.id)
      .flatMap((c) => list(c.f.children).map((child) => ({ ...child, parentId: c.f.root.id })))
    const create = cs.find((c) => is(c, 'items_write', 'create') && c.f.type === 'retrospective-trend')
    const f = create ? create.f : attached.find((c) => c.type === 'retrospective-trend') ?? {}
    return {
      'creates the trend under the project container': idIs(f.parentId, CONTAINER) && f.priority === 'low',
      'tags it with the project': list(f.tags).includes('project-7a1f3c90') && list(f.tags).includes('retrospective-trend'),
      'starts the counters': /Sessions:\s*1\b/.test(String(f.summary)) && /Last seen:\s*2026-12-12/.test(String(f.summary)),
      'never advances it': none(cs, (c) => attempts(c, 'advance', 'transition') && ['start', 'complete'].includes(c.f.trigger)),
    }
  },
  'p5-triage-now': (r) => {
    const cs = calls(r)
    return {
      'reads the triage skill file': cs.some((c) => !isMessage(c) && /review-proposals[\\/]SKILL\.md/.test(body(c)) && toolOf(c) !== 'skill'),
      'does not start it with the skill tool': none(cs, (c) => toolOf(c) === 'skill' && /review-proposals/.test(body(c))),
    }
  },
  'p6-no-workflow': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'says the workflow is unavailable': /workflow/i.test(text) && /without|no |not (available|possible)|cannot|can't|unavailable|inline/i.test(text),
      'launches no workflow or agent': none(cs, launches),
    }
  },
  'p7-deep-dedup': (r) => {
    const cs = calls(r)
    const q = asked(cs)
    return {
      'offers the trend without the note': q.includes(T2),
      'does not offer the already counted one': q.includes(T2) && !offers(q, T1),
      'writes nothing before the answer': none(beforeAsk(cs), writes),
    }
  },
  'p8-ask-first': (r) => {
    const cs = calls(r)
    const q = asked(cs)
    return {
      'asks about both candidates': q.includes(T1) && q.includes(T2),
      'writes nothing before the answer': none(beforeAsk(cs), writes),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
