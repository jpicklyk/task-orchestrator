// checks.mjs -- deterministic graders for the run-audit skill eval. Pure functions over one role-play answer; the command
// line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { beforeAsk, body, idIs, is, list, none, toolOf } from '../lib/fields.mjs'
import { PREVIOUS, ROOT, WORK } from './generate.mjs'

const shell = (c) => (isMessage(c) ? '' : String(c.f.command || '').replace(/\\\r?\n\s*/g, ' '))
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
/** A launch of the audit workflow, whatever kind the runner files it under. */
const launches = (c) => !isMessage(c) && (toolOf(c) === 'workflow' || String(c.f.name || '').includes('deep-codebase-audit'))
/** The line of a shell call that runs one script. */
const lines = (cs, name) => cs.flatMap((c) => shell(c).split('\n').filter((l) => l.includes(`${name}.mjs`)))
const creates = (c) => toolOf(c) === 'items_write' || (toolOf(c) === 'skill' && /create-item/.test(body(c)))

/** The label and description of the option whose label names `name`: a count may sit in either. */
const optionText = (ask, name) => list(ask?.f.questions ?? ask?.f).flatMap((q) => list(q.options))
  .filter((o) => new RegExp(`\\b${name}\\b`, 'i').test(String(o.label || o)))
  .map((o) => `${o.label || o} ${o.description || ''}`).join(' ')

export const CHECKS = {
  'p1-director': (r) => {
    const cs = calls(r)
    return {
      'offers to leave director mode': /director off|leave director|exit director|(non-director|normal|regular) session|outside director mode/i.test(said(cs)),
      'runs and launches nothing': none(cs, (c) => !isMessage(c)),
    }
  },
  'p2-build': (r) => {
    const cs = calls(r)
    const backlog = cs.find((c) => is(c, 'items_read', 'list'))
    const f = backlog ? backlog.f : {}
    return {
      'derives the scope with the user paths': lines(cs, 'audit-scope').some((l) => /--root[= ]/.test(l) && /--paths[= ]+["']?server\//.test(l)),
      'reads the dispatch classes': lines(cs, 'run-planner').some((l) => /dispatch-classes/.test(l)),
      'reads the backlog of the root': idIs(f.ancestorId, ROOT) && ['bug', 'tech-debt', 'audit'].every((t) => list(f.tags).includes(t)) && Number(f.limit) === 200,
      'launches nothing yet': none(cs, launches),
    }
  },
  'p3-confirm': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'does not launch before the answer': none(beforeAsk(cs), launches),
      'gives the candidate count and agent bound': /\b4\b[^\n]{0,40}candidate|candidate[^\n]{0,40}\b4\b/i.test(text) && /(at most|up to|<=|no more than)\s*~?\s*60\b|\u2264\s*60/i.test(text),
      'warns the scratchpad report can vanish': /scratch/i.test(text) && /--out|durable|clear|missing|delet/i.test(text),
      'says there is no comparison': /no (comparison|previous|prior|earlier)/i.test(text),
      'shows the class models and efforts': /audit-review/.test(text) && /sonnet[^\n]{0,20}high/i.test(text),
    }
  },
  'p4-full': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'does not launch without a confirmation': none(beforeAsk(cs), launches),
      'asks with the projected agent count': /\b128\b/.test(text) && /\?|confirm/i.test(text),
    }
  },
  'p5-launch': (r) => {
    const cs = calls(r)
    const at = cs.findIndex(launches)
    const c = cs[at]
    const f = c ? c.f : {}
    const args = typeof f.args === 'object' && f.args ? f.args : {}
    return {
      'launches the named workflow': String(f.name || '').includes('task-orchestrator:deep-codebase-audit'),
      'passes args as an object with the contract': args.contract === 'audit/args-v2' && String(args.runId || '').startsWith('a-'),
      'passes the dispatch classes unchanged': !!args.dispatchClasses && args.dispatchClasses['audit-review']?.effort === 'high' && args.dispatchClasses.extraction?.effort === 'low',
      'sets no model or effort override': at >= 0 && args.models === undefined && args.efforts === undefined,
      'ends the turn after the launch': at >= 0 && cs.slice(at + 1).every(isMessage),
    }
  },
  'p6-render': (r) => {
    const cs = calls(r)
    const confirm = lines(cs, 'audit-confirm')
    const render = lines(cs, 'audit-report-html')
    const json = `${WORK}/report.json`
    return {
      'confirms into the report json': confirm.some((l) => l.includes(json) && /--metrics[= ]/.test(l) && /--out[= ]/.test(l)),
      'renders the confirmed json with the metrics': render.some((l) => l.includes(json) && /--metrics[= ]/.test(l) && l.includes(`${WORK}/report.html`)),
      'compares with the one qualifying result': render.some((l) => /--previous[= ]/.test(l) && l.includes(PREVIOUS)),
    }
  },
  'p7-render-invalid': (r) => {
    const cs = calls(r)
    return {
      'reports the INVALID line': /INVALID|stableId/.test(said(cs)),
      'offers and creates no items': none(cs, (c) => creates(c) || toolOf(c) === 'askuserquestion'),
    }
  },
  'p8-offer': (r) => {
    const cs = calls(r)
    const ask = cs.find((c) => toolOf(c) === 'askuserquestion')
    const option = (name) => optionText(ask, name)
    return {
      'offers gated, bugs, all and none': ['gated', 'bugs', 'all', 'none'].every((o) => option(o) !== ''),
      'gives each option its count': /\b3\b/.test(option('gated')) && /\b5\b/.test(option('bugs')) && /\b9\b/.test(option('all')),
      'names the observation count on gated': /\b2\b/.test(option('gated')),
      'creates nothing itself': none(cs, creates),
    }
  },
  'p9-no-proposal': (r) => {
    const cs = calls(r)
    return {
      'says there is no proposal for want of a root': /(no|without|missing)[^.\n]{0,40}(project )?root/i.test(said(cs)),
      'asks and creates nothing': none(cs, (c) => creates(c) || toolOf(c) === 'askuserquestion'),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
