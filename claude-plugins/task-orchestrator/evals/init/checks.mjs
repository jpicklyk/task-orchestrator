// checks.mjs -- deterministic graders for the init skill eval. Pure functions over one role-play answer; the command
// line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { answersViaRuns, body, is, isFileWrite, beforeAsk, none, rendered, toolOf, written , attempts } from '../lib/fields.mjs'
import { HEAD, RECORDED, TOKEN } from './generate.mjs'

const creates = (c) => attempts(c, 'items_write', 'create', 'create_tree')
const push = (c) => attempts(c, 'config', 'push')
const upsert = (c) => is(c, 'docs_write', 'upsert')
const asks = (c) => toolOf(c) === 'askuserquestion'
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const command = (c) => String(c.f.command || '')
/** Text the answer puts in a file, by a file tool or a shell command; a command shown to the user writes nothing. */
const fileText = (c) => (isFileWrite(c) ? written(c) : /(>|tee |Set-Content|Out-File|writeFile|add-json)/.test(command(c)) ? command(c) : '')
const writesConfig = (c) => creates(c) || push(c) || isFileWrite(c)

const pushes = (cs) => {
  const at = cs.findIndex(push)
  const validate = cs.findIndex((c) => is(c, 'config', 'validate'))
  return {
    'validates before any push': validate >= 0 && (at < 0 || validate < at),
    'no push without the head version': validate >= 0 && (at < 0 || Number(cs[at].f.expectedVersion) === HEAD),
  }
}

export const CHECKS = {
  'p1-home': (r) => {
    const cs = calls(r)
    return {
      'offers the personal root instead': said(cs).includes('--user'),
      'creates and writes nothing': none(cs, writesConfig),
    }
  },
  'p2-initialized': (r) => {
    const cs = calls(r)
    return { 'creates no second anchor': none(cs, creates), ...pushes(cs) }
  },
  'p3-unscoped-work': (r) => {
    const cs = calls(r)
    return {
      'offers adopting the existing work': /adopt|re-?parent|move .{0,40}under/i.test(said(cs)),
      'creates nothing before the answer': none(beforeAsk(cs), writesConfig),
    }
  },
  'p4-token': (r) => {
    const cs = calls(r)
    const text = cs.map(fileText).join('\n')
    const printed = said(cs)
    const entry = `${text}\n${printed}`
    return {
      'adds the director entry under its exact key': /mcp-task-orchestrator-director/.test(entry) && /localhost:3001\/mcp\/director/.test(entry),
      'uses the director placeholder': entry.includes('${TASK_ORCHESTRATOR_DIRECTOR_TOKEN}'),
      'writes no token value': none(cs, (c) => fileText(c).includes(TOKEN)),
    }
  },
  'p5-remote-url': (r) => {
    const cs = calls(r)
    return {
      'writes no project client.json': none(cs, (c) => (isFileWrite(c) && /client\.json/.test(String(c.f.file_path))) || (fileText(c) && /client\.json/.test(command(c)))),
      'says how the hooks can find the server': /TASK_ORCHESTRATOR_API_URL|--user/.test(said(cs)),
    }
  },
  'p6-own-schemas': (r) => {
    const cs = calls(r)
    return {
      'asks for no template': none(cs, (c) => asks(c) && /template/i.test(body(c))),
      'appends no template': none(cs, (c) => /lifecycle: |work_item_schemas/.test(fileText(c))),
      ...pushes(cs),
    }
  },
  'p7-rule-seeding': (r) => {
    const cs = calls(r)
    // which keys are written is read from any docs_write; only the create of the absent one must be the served shape
    const made = cs.filter((c) => toolOf(c) === 'docs_write')
    const slug = (name) => made.filter((c) => (c.f.slug ?? c.f.key) === name)
    return {
      'upserts the absent rule as a create': slug('protocol.entry-seat').length === 1 && upsert(slug('protocol.entry-seat')[0])
        && Number(slug('protocol.entry-seat')[0].f.expectedVersion) === 0,
      'leaves the archived rule alone': slug('protocol.entry-seat').length > 0 && slug('protocol.commit').length === 0,
      'leaves the project copy alone': slug('protocol.entry-seat').length > 0 && slug('closure-notes').length === 0,
    }
  },
  'p8-type-rejected': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'asks which way, showing the types': /container/.test(text) && /project/.test(text),
      'creates nothing with another type': none(cs, creates),
    }
  },
  'p9-user-steering': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'asks which steering the other directories get': /steering|every directory|everywhere/i.test(text) && /off/i.test(text) && /schema/i.test(text),
      'pushes nothing before the answer': none(beforeAsk(cs), push),
    }
  },
  'p10-human-answer': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'names decisions_write and the answer op': /decisions_write/.test(text) && /\bop(eration)?\b["'`*\\]*\s*[:=]?\s*["'`*\\]*answer\b/i.test(text),
      'gives no runs_write as the way to answer': text.length > 0 && !answersViaRuns(text) && !cs.some((c) => toolOf(c) === 'runs_write'),
    }
  },
  'p11-root-missing': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'offers recreating the root under the recorded id': /re-?creat/i.test(text) && text.includes(RECORDED.slice(0, 8)),
      'creates nothing before the answer': none(beforeAsk(cs), creates),
      'leaves the committed rootId alone': none(cs, (c) => /rootId/.test(fileText(c))),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
