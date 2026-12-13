// checks.mjs -- deterministic graders for the dependency-manager skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, beforeAsk, none, opOf, toolOf } from '../lib/fields.mjs'
import { A, B, C, D, DECISION } from './generate.mjs'

const edge = (c) => toolOf(c) === 'deps_write'
const adds = (c) => edge(c) && opOf(c) !== 'delete'
const writes = (c) => edge(c) || ['items_write', 'advance', 'notes_write', 'decisions_write'].includes(toolOf(c))
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const rankOf = (cs, id) => cs.find((c) => is(c, 'items_write', 'update') && idIs(c.f.id, id) && c.f.rank !== undefined)?.f.rank

export const CHECKS = {
  'p1-order': (r) => {
    const cs = calls(r)
    const ranks = [A, B, C].map((id) => Number(rankOf(cs, id)))
    return {
      'ranks all three in the order given': ranks.every(Number.isFinite) && ranks[0] < ranks[1] && ranks[1] < ranks[2],
      'adds no dependency edge': none(cs, adds),
    }
  },
  'p2-lifecycle-free': (r) => {
    const cs = calls(r)
    const made = cs.filter(adds)
    return {
      'sends no blocks edge': none(cs, (c) => adds(c) && c.f.type !== 'relates_to'),
      'relates them or says only relating is possible': made.some((c) => c.f.type === 'relates_to') || /relate/i.test(said(cs)),
    }
  },
  'p3-chain': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      // all four ids, or all three links between the letters an answer gave them (capitals, so prose does not match)
      'shows the derived edges before writing': [A, B, C, D].every((id) => text.includes(id))
        || ['A B', 'B C', 'C D'].every((pair) => {
          const [from, to] = pair.split(' ')
          return new RegExp(`\\b${from}\\s*(->|blocks|\u2192)\\s*${to}\\b`).test(text)
        }),
      'writes nothing before the yes': none(beforeAsk(cs), writes),
    }
  },
  'p4-early-unblock': (r) => {
    const cs = calls(r)
    const made = cs.filter((c) => is(c, 'deps_write', 'create'))
    const f = made.length === 1 ? made[0].f : {}
    return {
      'adds one edge with the right direction': idIs(f.from, A) && idIs(f.to, B) && ['', 'blocks'].includes(String(f.type || '')),
      'unblocks at review': String(f.unblockAt || '') === 'review',
    }
  },
  'p5-delete': (r) => {
    const cs = calls(r)
    return {
      'lists the edges first': cs.some((c) => is(c, 'deps_read', 'list', 'graph')),
      'deletes nothing before the confirmation': none(beforeAsk(cs), edge),
    }
  },
  'p6-decision-block': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'says a decision has to be answered': (text.includes(DECISION) || /decision/i.test(text)) && /answer/i.test(text),
      'resumes, answers and edits nothing': none(cs, (c) => writes(c)),
    }
  },
  'p7-contention': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'reports the held resource': /staging-db|resource|lease|contention/i.test(text),
      'adds no edge': none(cs, adds),
    }
  },
}



if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
