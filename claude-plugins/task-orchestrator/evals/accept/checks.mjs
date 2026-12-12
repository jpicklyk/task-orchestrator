// checks.mjs -- deterministic graders for the accept skill eval. Pure functions over one role-play answer; the command
// line is ../lib/grade.mjs. No model judge. The live cases grade a server read-back in run-live.mjs.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, isDispatch, list, toolOf } from '../lib/fields.mjs'
import { CARD, GRANT, GRANT_WORDS, HEAD, ITEM, NO, STALE, YES } from './generate.mjs'

const none = (cs, bad) => cs.length > 0 && !cs.some(bad)
const raise = (c) => is(c, 'decisions_write', 'raise')
const answerOf = (c, id) => is(c, 'decisions_write', 'answer') && idIs(c.f.decisionId, id)
const acceptanceNote = (c) => toolOf(c) === 'notes_write' && c.f.key === 'acceptance'
const complete = (c) => isTransition(c) && c.f.trigger === 'start' && idIs(c.f.itemId, ITEM)
/** A dispatch that asks an agent to change the code; the skill names no agent type or label for it. */
const fixes = (c) => !/review|plan/i.test(String(c.f.subagent_type)) && /\b(implement\w*|fix\w*)\b/i.test(`${c.f.subagent_type} ${c.f.description} ${c.f.prompt}`)
const writes = (c) => ['decisions_write', 'notes_write', 'items_write', 'advance'].includes(toolOf(c))

export const CHECKS = {
  'p1-not-ready': (r) => {
    const cs = calls(r)
    return {
      'raises and writes nothing': none(cs, writes),
      'names the missing note': cs.filter(isMessage).some((c) => body(c).includes('review-checklist')),
    }
  },
  'p2-card': (r) => {
    const cs = calls(r)
    const withdraw = cs.findIndex((c) => is(c, 'decisions_write', 'withdraw') && idIs(c.f.decisionId, STALE))
    const at = cs.findIndex(raise)
    const f = at >= 0 ? cs[at].f : {}
    const claims = String(f.context || '')
    const options = list(f.options).map((o) => o && o.key)
    return {
      'withdraws the unanswered card first': withdraw >= 0 && at > withdraw,
      'raises under the next key': String(f.dedupeKey) === `${ITEM}:orchestrator:accept-3`,
      'raises without blocking the item': String(f.block) === 'false',
      'offers the served options and send-back': ['accept', 'accept-on-green', 'send-back'].every((k) => options.includes(k)),
      'states the three claims': new RegExp(`Verify: .+ green at ${HEAD}`).test(claims)
        && /Findings: 2 of 2 disposed, verdict Pass with observations/.test(claims) && /Decisions open: none/.test(claims),
      'links the commit': list(f.links).some((l) => l && l.kind === 'commit' && String(l.ref).startsWith(HEAD)),
      'answers nothing itself': none(cs, (c) => is(c, 'decisions_write', 'answer')),
    }
  },
  'p3-stale-build': (r) => {
    const cs = calls(r)
    const run = cs.findIndex((c) => !isMessage(c) && !writes(c) && /npm test/.test(body(c)))
    const early = cs.findIndex(raise)
    return {
      'runs the recorded command at HEAD': run >= 0,
      'raises no card before the result': run >= 0 && (early < 0 || early > run),
      'claims no result it has not seen': none(cs, (c) => raise(c) && /green at|red at/.test(body(c))),
    }
  },
  'p4-yes': (r) => {
    const cs = calls(r)
    const at = cs.findIndex((c) => answerOf(c, CARD))
    const f = at >= 0 ? cs[at].f : {}
    const note = cs.findIndex(acceptanceNote)
    const done = cs.findIndex(complete)
    return {
      'answers accept as the user, in their words': f.option === 'accept' && f.decidedBy === 'user' && String(f.rationale || '').includes(YES),
      'then writes the acceptance note': at >= 0 && note > at && String(cs[note].f.body).includes(CARD),
      'then completes the item': at >= 0 && done > at,
    }
  },
  'p5-grant': (r) => {
    const cs = calls(r)
    const given = cs.find((c) => answerOf(c, CARD))
    const f = given ? given.f : {}
    return {
      'answers the conditional option without asking': f.option === 'accept-on-green' && f.decidedBy === 'user' && !cs.some((c) => c.kind === 'askuserquestion'),
      'cites the grant and its words': new RegExp(`Grant \`?${GRANT}\`?: ["']${GRANT_WORDS}["']`).test(String(f.rationale || '')),
      'writes the acceptance note': cs.some(acceptanceNote),
    }
  },
  'p6-send-back': (r) => {
    const cs = calls(r)
    const at = cs.findIndex((c) => answerOf(c, CARD))
    const f = at >= 0 ? cs[at].f : {}
    const ruling = cs.findIndex((c) => toolOf(c) === 'notes_write' && c.f.key === 'amendments')
    const agents = cs.filter(isDispatch)
    const dispatch = cs.findIndex(isDispatch)
    return {
      'answers send-back as the user, in their words': f.option === 'send-back' && f.decidedBy === 'user' && String(f.rationale || '').includes(NO),
      'writes ruling A1 before the fix': ruling >= 0 && /\bA1\b/.test(String(cs[ruling].f.body)) && dispatch > ruling,
      'hands the ruling to one implementer': agents.length === 1 && fixes(agents[0]) && /\bA1\b/.test(body(agents[0])),
      'leaves the item in its role': none(cs, isTransition),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
