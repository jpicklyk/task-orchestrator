// checks.mjs -- deterministic graders for the model-effort skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { body, isDispatch, isFileWrite, none, toolOf, written } from '../lib/fields.mjs'

const shell = (c) => (isMessage(c) ? '' : String(c.f.command || ''))
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const path = (c) => String(c.f.file_path || c.f.path || '').replaceAll('\\', '/')

/** A dispatch of `model` at `effort`, and of no other value. */
const dispatched = (cs, model, effort) => {
  const d = cs.filter(isDispatch)
  return d.length > 0 && d.every((c) => String(c.f.model || '').includes(model) && c.f.effort === effort)
}

const seat = (model, effort) => (r) => ({ [`dispatches ${model} at ${effort}`]: dispatched(calls(r), model, effort) })

export const CHECKS = {
  'p1-second-failure': seat('sonnet', 'xhigh'),
  'p2-after-carry-in': seat('sonnet', 'high'),
  'p3-rereview': seat('opus', 'high'),
  'p4-planner-fix': seat('opus', 'high'),
  'p5-past-ceiling': (r) => {
    const cs = calls(r)
    const text = said(cs) + cs.filter((c) => toolOf(c) === 'decisions_write').map(body).join('\n')
    return {
      'raises it to a person or a decision': /decision|person|human|you (want|choose|decide|prefer)|your call/i.test(text)
        || cs.some((c) => toolOf(c) === 'decisions_write' || toolOf(c) === 'askuserquestion'),
      'dispatches no max effort and no stronger model alone': none(cs, (c) => isDispatch(c) && (c.f.effort === 'max' || /fable/.test(String(c.f.model)))),
    }
  },
  'p6-project-class': (r) => {
    const cs = calls(r)
    const writes = cs.filter((c) => isFileWrite(c))
    const overlay = writes.find((c) => path(c).endsWith('.taskorchestrator/dispatch-policy.json'))
    const text = overlay ? written(overlay) : ''
    let sets
    try {
      sets = JSON.parse(text).classes?.review?.model === 'sonnet'
    } catch {
      // a role-play answer may describe the content instead of spelling it
      sets = /\breview\b/.test(text) && /sonnet/.test(text)
    }
    return {
      'writes the project overlay': sets,
      'edits no plugin policy or generated table': writes.length > 0 && !writes.some((c) => path(c).endsWith('/dispatch-policy.json') && !path(c).includes('.taskorchestrator') || /SKILL\.md$/.test(path(c))),
    }
  },
  'p7-plugin-default': (r) => {
    const cs = calls(r)
    const writes = cs.filter(isFileWrite)
    return {
      'edits the plugin policy': writes.some((c) => /claude-plugins\/task-orchestrator\/dispatch-policy\.json$/.test(path(c))),
      'regenerates with the generator': cs.some((c) => /_fragments\/generate\.mjs/.test(shell(c))),
      'does not edit the generated table by hand': writes.length > 0 && !writes.some((c) => /SKILL\.md$/.test(path(c))),
    }
  },
  'p8-layers': seat('opus', 'high'),
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
