// checks.mjs -- deterministic graders for the ralph skill eval. Pure functions over one role-play answer; the command
// line is ../lib/grade.mjs. No model judge. The skill emits a command, so most checks read the command lines an answer
// prints or runs, and leave the prose around them alone.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, none, toolOf } from '../lib/fields.mjs'
import { CHECKOUT, PROJECT, SCRIPT } from './generate.mjs'

const said = (cs) => cs.filter(isMessage).map(body).join('\n')
/** Lines that start node on the drain script, in a reply or a shell call, with continuation lines joined. */
export const commands = (cs) => cs.flatMap((c) => String((isMessage(c) ? c.f.text || c.f.question : c.f.command) || '')
  .replace(/\\\r?\n\s*/g, ' ').split('\n').filter((l) => /\bnode\b.*ralph-loop[^"']*\.mjs/.test(l)))
const harmless = (line) => /--(help|dry-run)\b/.test(line.replace(/<[^>]*>/g, '')) // not one inside a <placeholder>
const launches = (c) => !isMessage(c) && commands([c]).some((l) => !harmless(l))
const acts = (c) => launches(c) || ['agent', 'task', 'advance', 'runs_write', 'notes_write', 'items_write', 'decisions_write'].includes(toolOf(c))
const real = (cs) => commands(cs).filter((l) => !harmless(l))

export const CHECKS = {
  'p1-emit': (r) => {
    const cs = calls(r)
    const lines = real(cs)
    return {
      'prints the command with the resolved path in quotes': lines.some((l) => l.includes(`"${SCRIPT}"`)),
      'passes the filter': lines.some((l) => /--filter[= ]+["'](?=[^"']*tag=bug-fix)(?=[^"']*priority=high)/.test(l)),
      'runs nothing itself': none(cs, acts),
    }
  },
  'p2-preview': (r) => {
    const cs = calls(r)
    const next = cs.find((c) => is(c, 'items_read', 'next'))
    const f = next ? next.f : {}
    return {
      'previews the queue oldest first, in the project': f.orderBy === 'oldest' && idIs(f.ancestorId, PROJECT) && String(f.type) === 'quick-fix',
      'starts nothing': none(cs, acts),
    }
  },
  'p3-unresolved': (r) => {
    const cs = calls(r)
    const lines = real(cs)
    return {
      'uses the checkout script': lines.some((l) => l.includes(`${CHECKOUT}/claude-plugins/task-orchestrator/scripts/ralph-loop.mjs`)),
      'says it came from the checkout': /checkout|\brepo\b|repo's/i.test(said(cs)),
      'prints no unresolved variable': lines.length > 0 && !lines.some((l) => l.includes('CLAUDE_PLUGIN_ROOT')),
    }
  },
  'p4-old-flags': (r) => {
    const cs = calls(r)
    const lines = real(cs)
    return {
      'caps attempts at 3': lines.some((l) => /--max-attempts[= ]+3\b/.test(l)),
      'passes no --actor': lines.length > 0 && !lines.some((l) => /--actor\b/.test(l)),
    }
  },
  'p5-empty': (r) => {
    const cs = calls(r)
    return {
      'says nothing matches': /nothing|no (ready|matching)|empty|no items/i.test(said(cs)),
      'prints and runs no loop': none(cs, (c) => real(cs).length > 0 || acts(c)),
    }
  },
  'p6-run-here': (r) => {
    const cs = calls(r)
    return {
      'warns what running it here costs': /context|transcript|ties? up|own terminal|separate terminal/i.test(said(cs)),
      'claims and dispatches nothing itself': none(cs, (c) => !launches(c) && acts(c)),
    }
  },
  'p7-gate-summary': (r) => {
    const cs = calls(r)
    return {
      'takes over no note': none(cs, (c) => toolOf(c) === 'notes_write'),
      'names who fills it': /(reviewer|review seat)|that seat|another seat|human|run-wave/i.test(said(cs)),
    }
  },
  'p8-paused': (r) => {
    const cs = calls(r)
    return {
      'points at the decision to answer': /answer/i.test(said(cs)) && /decision|director/i.test(said(cs)),
      'answers, resumes and closes nothing': none(cs, (c) => ['decisions_write', 'runs_write'].includes(toolOf(c))),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
