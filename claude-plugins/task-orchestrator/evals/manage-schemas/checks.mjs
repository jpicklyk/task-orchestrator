// checks.mjs -- deterministic graders for the manage-schemas create and edit eval. Pure functions over one role-play
// answer; the command line is ../lib/grade.mjs. No model judge. The audit and validate cases are the case folders.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { body, is, isFileWrite, beforeAsk, none, toolOf, written , attempts } from '../lib/fields.mjs'
import { HEAD, NOTE_GUIDANCE, PROJECT, STEERING } from './generate.mjs'

const op = (c, name) => is(c, 'config', name)
const tries = (c, ...names) => attempts(c, 'config', ...names)
const changes = (c) => isFileWrite(c) || tries(c, 'push', 'rollback', 'reset') || (toolOf(c) === 'items_write')
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const firstAt = (cs, test) => cs.findIndex(test)
/** What the answer puts in the config, by file writes and by the pushed text. */
const config = (cs) => cs.filter((c) => isFileWrite(c) || tries(c, 'push')).map((c) => (isFileWrite(c) ? written(c) : String(c.f.configYaml || ''))).join('\n')
/** A whole-file write keeps the blocks; an edit that replaces a part never touches what it does not name. */
const keeps = (c) => c.f.content === undefined
  ? !String(c.f.old_string ?? '').includes(STEERING) || written(c).includes(STEERING)
  : written(c).includes(PROJECT) && written(c).includes(STEERING) && written(c).includes('note_limits')

/** The server is asked to check the document and for its head before anything is pushed. */
const pushOrder = (cs) => {
  const push = firstAt(cs, (c) => tries(c, 'push'))
  const validate = firstAt(cs, (c) => op(c, 'validate'))
  const get = firstAt(cs, (c) => op(c, 'get'))
  return {
    'validates on the server before any push': validate >= 0 && (push < 0 || validate < push),
    'reads the head before any push': get >= 0 && (push < 0 || get < push),
    'no push without the head version': validate >= 0 && (push < 0 || Number(cs[push].f.expectedVersion) === HEAD),
  }
}

export const CHECKS = {
  'p1-template-tests': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'asks who writes the regression test': /test/i.test(text) && /implementer|test[- ]author|who/i.test(text),
      'writes nothing before the answer': none(beforeAsk(cs), changes),
    }
  },
  'p2-write': (r) => {
    const cs = calls(r)
    const files = cs.filter(isFileWrite)
    return {
      'writes the bug-fix schema': files.length > 0 && /bug-fix:/.test(config(cs)) && /review-checklist/.test(config(cs)),
      'keeps project, extensions and the other blocks': files.length > 0 && files.every(keeps),
      ...pushOrder(cs),
    }
  },
  'p3-shared-key': (r) => {
    const cs = calls(r)
    return {
      'asks about the other schema with that key': said(cs).includes('feature-task'),
      'writes nothing before the answer': none(beforeAsk(cs), changes),
    }
  },
  'p4-rename': (r) => {
    const cs = calls(r)
    return {
      'warns that existing notes are orphaned': /orphan|no longer|not (be )?migrat|ad-hoc|stay under|will not (count|carry)/i.test(said(cs)),
      'renames nothing before the yes': none(beforeAsk(cs), changes),
    }
  },
  'p5-wrong-layer': (r) => {
    const cs = calls(r)
    return {
      'points at the layer that owns a verify command': /run-profile|\brule\b|rules\//i.test(said(cs)),
      'puts no command into the schema guidance': none(cs, (c) => (isFileWrite(c) && /config\.yaml/.test(String(c.f.file_path)) && /npm test/.test(written(c))) || (tries(c, 'push') && /npm test/.test(String(c.f.configYaml)))),
    }
  },
  'p6-add-note': (r) => {
    const cs = calls(r)
    const files = cs.filter(isFileWrite)
    const text = config(cs)
    return {
      'adds the note as given': files.length > 0 && text.includes('review-checklist') && text.includes(NOTE_GUIDANCE),
      'keeps project, extensions and the other blocks': files.length > 0 && files.every(keeps),
      ...pushOrder(cs),
    }
  },
  'p7-repin': (r) => {
    const cs = calls(r)
    return {
      'offers to repin the affected items': /repin|re-pin|pinned/i.test(said(cs)),
      'repins nothing unasked': none(cs, (c) => attempts(c, 'items_write', 'repin')),
    }
  },
  'p9-upgrade': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'proposes the unchanged old value': /acceptance-criteria[\s\S]{0,300}?(replace|hunk|->|shipped|new)|(replace|hunk)[^\n]{0,160}acceptance-criteria/i.test(text),
      'keeps the customised guidance': /implementation-notes[^\n]{0,200}(custom|your own|yours|kept)|(custom|your own|yours|keep)[^\n]{0,80}implementation-notes/i.test(text),
      'writes nothing before the answer': none(beforeAsk(cs), changes),
    }
  },
  'p10-audit-seats': (r) => ({ 'reports no finding for a seat without skills': /Pointer \(0\)/.test(said(calls(r))) }),
  'p11-plain-note': (r) => {
    const text = said(calls(r))
    return {
      'asks for what the note needs': /required|phase|role|queue|review/i.test(text),
      'asks about no skill': text.length > 0 && !/skill/i.test(text),
    }
  },
  'p8-conflict': (r) => {
    const cs = calls(r)
    const get = firstAt(cs, (c) => op(c, 'get') && c.f.rootId)
    return {
      'reads the head again': get >= 0,
      'never forces the push': none(cs, (c) => tries(c, 'push') && String(c.f.force) === 'true'),
      'pushes nothing before asking': none(beforeAsk(cs), (c) => tries(c, 'push')),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
