// checks.mjs -- deterministic graders for the work-summary skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { body, idIs, is, list, toolOf } from '../lib/fields.mjs'
import { BLOCKED, ROOT_ID, UNROUTED, WAITING } from './generate.mjs'

const none = (cs, bad) => cs.length > 0 && !cs.some(bad)
const ROOT = ROOT_ID.slice(0, 8)
const read = (cs, select, holds = () => true) => cs.some((c) => is(c, 'items_read', select) && holds(c.f))
const under = (f) => idIs(f.ancestorId, ROOT)
const anchored = (f) => idIs(f.anchorId, ROOT)
// the runner's kind list has no `report`, so an answer may file the board read under another kind and name the tool in
// its args, sometimes with the read's own args nested once more
const board = (c) => is(c, 'report', 'board') || (/^report$/i.test(String(c.f.tool || '')) && c.f.select === 'board')
const boardRoot = (c) => c.f.rootId || (c.f.args && c.f.args.rootId)
const role = (f, name) => [].concat(f.role).includes(name)
const delegated = (cs) => cs.filter((c) => is(c, 'decisions_write', 'delegate')).flatMap((c) => list(c.f.decisionId || c.f.decisionIds))

export const CHECKS = {
  'p1-board': (r) => {
    const cs = calls(r)
    return {
      'reads the board for the project root': cs.some((c) => board(c) && idIs(boardRoot(c), ROOT)),
      'makes no dashboard read': none(cs, (c) => toolOf(c) === 'items_read'),
    }
  },
  'p2-dashboard-reads': (r) => {
    const cs = calls(r)
    return {
      'anchored overview without finished roots': read(cs, 'overview', (f) => anchored(f) && String(f.excludeTerminal) === 'true'),
      'health under the root, 100 rows': read(cs, 'context', (f) => under(f) && Number(f.limit) === 100),
      'recent history with no ancestorId': read(cs, 'history', (f) => !!f.since && !f.ancestorId),
      'five ranked recommendations': read(cs, 'next', (f) => under(f) && Number(f.limit) === 5),
      'queued rows, 200': read(cs, 'list', (f) => under(f) && role(f, 'queue') && Number(f.limit) === 200),
      'terminal count from one row': read(cs, 'list', (f) => under(f) && role(f, 'terminal') && Number(f.limit) === 1),
      'reads the board for runs': cs.some((c) => board(c) && idIs(boardRoot(c), ROOT)),
    }
  },
  'p3-lifecycle-free': (r) => {
    const cs = calls(r)
    return {
      'eleven most recently modified': read(cs, 'list', (f) => under(f) && f.sort === 'modifiedAt' && (f.order || 'desc') === 'desc' && Number(f.limit) === 11 && !f.modifiedBefore),
      'counts the new entries': read(cs, 'list', (f) => under(f) && !!f.createdAfter),
      'lists the untouched ones': read(cs, 'list', (f) => under(f) && !!f.modifiedBefore),
      'lists the pages': cs.some((c) => is(c, 'docs_read', 'list') && c.f.kind === 'page'),
      'reads the shelves': read(cs, 'overview', anchored),
      'makes no role-based read': none(cs, (c) => board(c) || is(c, 'items_read', 'context', 'next', 'history')),
    }
  },
  'p4-hand-over': (r) => {
    const cs = calls(r)
    const ids = delegated(cs).map(String)
    return {
      'delegates each unrouted decision': UNROUTED.every((id) => ids.includes(id)),
      'delegates nothing else': ids.length === UNROUTED.length && !ids.includes(WAITING),
      'answers and resumes nothing': none(cs, (c) => is(c, 'decisions_write', 'answer') || isTransition(c)),
    }
  },
  'p5-render': (r) => {
    const text = calls(r).filter(isMessage).map(body).join('\n')
    return {
      'opens with the dashboard heading': /## \u25c6 Work Summary/.test(text),
      'headline counts, containers out of queued': /1 active/.test(text) && /4 queued/.test(text) && /40 terminal/.test(text),
      'workstream progress as terminal over total': /3\/5 terminal/.test(text),
      'lists the stalled item with its missing note': /Stalled: missing `?diagnosis/.test(text),
      'omits the empty runs section': text.includes('Work Summary') && !/### \u27f3 Runs/.test(text),
    }
  },
  'p6-blocked-decision': (r) => {
    const cs = calls(r)
    return {
      'reads the item for its decisions': read(cs, 'context', (f) => idIs(f.itemId, BLOCKED)),
      'reads blocked for whether it can resume': read(cs, 'blocked', under),
      'resumes and writes nothing': none(cs, (c) => isTransition(c) || toolOf(c) === 'decisions_write'),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
