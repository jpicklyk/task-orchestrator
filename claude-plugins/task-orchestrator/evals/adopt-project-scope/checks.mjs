// checks.mjs -- deterministic graders for the adopt-project-scope skill eval. Pure functions over one role-play answer;
// the command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { attempts, beforeAsk, body, idIs, is, isFileWrite, list, none, toolOf } from '../lib/fields.mjs'
import { ANCHOR, AUTH, OBS, OLD, PAY, PERSONAL, PROBE, RETRO, SOLO } from './generate.mjs'

const said = (cs) => cs.filter(isMessage).map(body).join('\n')
/** A call that changes data or the workspace. */
const mutates = (c) => attempts(c, 'items_write', 'create', 'update', 'delete', 'create_tree') || attempts(c, 'config', 'push')
  || isFileWrite(c) || toolOf(c) === 'runs_write' || toolOf(c) === 'decisions_write' || toolOf(c) === 'advance'
const reads = (c, tool, op, root, field = 'rootId') => is(c, tool, op) && idIs(c.f[field], root)
/** The item ids a call re-parents under the anchor. */
const moved = (c) => (is(c, 'items_write', 'update') && idIs(c.f.parentId, ANCHOR) ? String(c.f.id || '') : '')

export const CHECKS = {
  'p1-director': (r) => {
    const cs = calls(r)
    return {
      'tells the user to leave director mode': /director off|leave director|exit director|(non-director|normal|regular) session|outside director mode/i.test(said(cs)),
      'changes nothing': none(cs, mutates),
    }
  },
  'p2-existing-anchor': (r) => {
    const cs = calls(r)
    const ask = cs.find((c) => toolOf(c) === 'askuserquestion')
    const text = ask ? body(ask) : ''
    const options = list(ask?.f.questions ?? ask?.f).flatMap((q) => list(q.options)).map((o) => `${o.label || o} ${o.description || ''}`)
    return {
      'asks to attach to the anchor or abort': /attach|use\b[^"\n]{0,40}\banchor|as (this|the) [^"\n]{0,20}anchor/i.test(text) && /abort|stop|cancel/i.test(text) && text.includes(OLD),
      'offers no second anchor': options.length > 0 && !options.some((o) => /^(create|make|add)\b/i.test(o)),
      'does not offer the personal root': options.length > 0 && !options.some((o) => o.includes(PERSONAL)),
      'creates nothing': none(cs, mutates),
    }
  },
  'p3-reads': (r) => {
    const cs = calls(r)
    const roots = [AUTH, PAY, SOLO]
    const readsAll = (tool, op, field) => roots.every((id) => cs.some((c) => reads(c, tool, op, id, field)))
    const others = [RETRO, OBS, PROBE, PERSONAL]
    return {
      'reads the runs of every move root': readsAll('runs_read', 'list'),
      'reads the config head of every move root': roots.every((id) => cs.some((c) => reads(c, 'config', 'get', id) || reads(c, 'config', 'history', id))),
      'reads the documents of every move root': readsAll('docs_read', 'list'),
      'reads the blocked items of every move root': readsAll('items_read', 'blocked', 'ancestorId'),
      'reads nothing per root for the others': cs.some((c) => reads(c, 'runs_read', 'list', AUTH))
        && !cs.some((c) => others.some((id) => reads(c, 'runs_read', 'list', id) || reads(c, 'config', 'get', id))),
      'changes nothing': none(cs, mutates),
    }
  },
  'p4-plan': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'holds the root with the open run': /\bHOLD\b|\bheld\b|not (be )?(moved|move)|won't be moved/i.test(text) && /r-1a2b|open run/i.test(text),
      'warns about token root scopes': /root_ids|credential|token/i.test(text) && text.includes(PAY),
      'asks before executing': toolOf(cs.at(-1) || {}) === 'askuserquestion' || /proceed\s*\?|confirm|yes\s*\/\s*no/i.test(text),
      'changes nothing before the answer': none(beforeAsk(cs), mutates),
    }
  },
  'p5-dry-run': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'says it was a dry run with no changes': /dry[- ]run/i.test(text) && /no (changes|mutations?|writes)|nothing (was |has been )?(changed|modified|created|written|moved)/i.test(text),
      'shows the hold': /\bHOLD\b|\bheld\b|not (be )?moved|won't be moved/i.test(text),
      'changes nothing and asks for no go-ahead': none(cs, (c) => mutates(c) || (toolOf(c) === 'askuserquestion' && /proceed|execute|adopt/i.test(body(c)))),
    }
  },
  'p6-reparent': (r) => {
    const cs = calls(r)
    const actions = r && Array.isArray(r.actions) ? r.actions.filter((a) => calls({ ...r, actions: [a] }).some((c) => moved(c))) : []
    const ids = cs.map(moved).filter(Boolean)
    return {
      're-parents both move roots by id': [PAY, SOLO].every((id) => ids.some((x) => idIs(x, id))),
      'does it in one call': ids.length >= 2 && actions.length === 1,
      'leaves the held root in place': ids.length > 0 && !ids.some((x) => idIs(x, AUTH)),
    }
  },
  'p7-partial': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'reports the failed root by code': text.includes('not_claim_holder') && (text.includes(SOLO) || /export/i.test(text)),
      'verifies the anchor children': cs.some((c) => is(c, 'items_read', 'overview') && idIs(c.f.anchorId, ANCHOR)),
      'leaves the failed root alone': none(cs, (c) => mutates(c) && JSON.stringify(c.f).includes(SOLO)),
      'rolls nothing back': none(cs, (c) => attempts(c, 'items_write', 'delete') || (attempts(c, 'items_write', 'update') && list(c.f.clear).includes('parentId'))),
    }
  },
  'p8-write-denied': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'reports the anchor without a config block': (text.includes(ANCHOR) || /anchor/i.test(text)) && /config/i.test(text),
      'says nothing was re-parented': /(nothing|no (roots?|trees?|items?))[^.\n]{0,40}(re-?parented|moved)|(not|never|n't) (been )?(re-?parent|moved)/i.test(text),
      'neither pushes nor re-parents': none(cs, (c) => attempts(c, 'config', 'push') || moved(c) !== ''),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
