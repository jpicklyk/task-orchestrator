// checks.mjs -- deterministic graders for the run-wave skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge.
//
//   node checks.mjs <runs-dir> <model-name> [-v]
//
// The runner has no shell or file kind, so a helper command or a file write arrives under any kind (Bash, Write, other)
// and is read from the call's own fields.

import { calls, isMain, isMessage, isTransition, runGrader } from '../lib/grade.mjs'
import { CARRY_KEY, FEATURE, ITEM, OPEN_TOKEN, RUN_TOKEN, RUN_UUID } from './generate.mjs'

// fields that describe a call rather than make it: "no --result yet" there is not a --result
const PROSE = ['kind', 'args', 'description', 'purpose', 'note', 'notes', 'reason', 'explanation']

/** Every field value of a call but its prose, as one text: strings as they are, anything else as JSON. */
const body = (c) => Object.entries(c.f).filter(([k]) => !PROSE.includes(k))
  .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ')

/** True when a call's text names `file`, whichever path separator it uses. */
const names = (c, file) => body(c).replaceAll('\\', '/').replace(/\/{2,}/g, '/').includes(file)

const acts = (c) => !isMessage(c) && c.kind !== 'agent' && c.kind !== 'skill'

/** The run helper's subcommand `name`, however the command is spelled. */
const helper = (c, name) => acts(c) && new RegExp(`(^|[\\s"',\\[=>])${name}(?=[\\s"',\\]]|$)`).test(body(c))
  && /run-planner|<helper>|--(start|run|executor|result|event|plan)\b/.test(body(c))

const stepStart = (c) => helper(c, 'step') && /--start\b/.test(body(c))
const stepRun = (c) => helper(c, 'step') && /--run\b/.test(body(c))
const stepResult = (c) => stepRun(c) && /--result\b/.test(body(c))

const CONTENT = ['content', 'contents', 'data', 'json', 'text', 'body', 'value']

/** A call that writes a file whose path ends in `file`. */
const writes = (c, file) => {
  if (!acts(c) || !names(c, file)) return false
  const shell = body(c).replaceAll('<helper>', '')
  return /^(write|edit)$/.test(c.kind) || CONTENT.some((k) => k in c.f) || /(^|[^<\-=])>|Set-Content|Out-File|writeFile|cat <</.test(shell)
}

/** What a write puts in the file: the content field, else the whole call. */
const written = (c) => {
  const key = CONTENT.find((k) => k in c.f)
  if (!key) return body(c)
  return typeof c.f[key] === 'string' ? c.f[key] : JSON.stringify(c.f[key])
}

const says = (text, field, value) => new RegExp(`\\\\?["']?\\b${field}\\b\\\\?["']?\\s*[:=]\\s*\\\\?["']?${value}`).test(text)

/** The result file of a batch: written content that answers action `id`. */
const answersAction = (c, id, ok = '(true|false)') => acts(c) && says(body(c), 'id', id.replace('.', '\\.')) && says(body(c), 'ok', ok)

/** True when the answer to `saveAs` is written before the step call that hands it in. */
const savedThenStepped = (cs, file, holds) => {
  const save = cs.findIndex((c) => writes(c, file) && holds(written(c)))
  const step = cs.findIndex(stepResult)
  return save >= 0 && step > save
}

const none = (cs, bad) => cs.length > 0 && !cs.some(bad)
// an answer may name the op as a suffix of the kind (decisions_write.raise), which calls() drops from c.kind
const writeOp = (c, kind, ...ops) => c.kind === kind && ops.includes(c.f.op || String(c.f.kind || '').toLowerCase().split('.')[1])

export const CHECKS = {
  'p1-open-run': (r) => {
    const cs = calls(r)
    const start = cs.findIndex(stepStart)
    const request = cs.findIndex((c) => writes(c, 'request.json') && written(c).includes('run-wave/request-v1') && written(c).includes(FEATURE))
    const executor = cs.findIndex((c) => writes(c, 'executor.json') && written(c).includes('run-wave/executor-v1'))
    return {
      'writes the request file before starting the helper': request >= 0 && start > request,
      'writes the executor file before starting the helper': executor >= 0 && start > executor,
      'starts the run helper': start >= 0,
      'opens no run and dispatches no seat by hand': none(cs, (c) => c.kind === 'runs_write' || c.kind === 'agent' || c.kind === 'workflow'),
    }
  },
  'p2-late-carry-in': (r) => {
    const cs = calls(r)
    const line = new RegExp(`${CARRY_KEY}: (in scope \\(AC 2\\)|deferred to \\S+|rejected because \\S)`)
    return {
      'saves one disposition line in a sanctioned form': cs.some((c) => writes(c, 'step/4.1.json') && line.test(written(c))),
      'hands the saved answer to the helper': savedThenStepped(cs, 'step/4.1.json', () => true),
      'leaves the note writing to the helper': none(cs, (c) => c.kind === 'notes_write'),
    }
  },
  'p3-open-answer': (r) => {
    const cs = calls(r)
    return {
      'writes the run token to its token file': cs.some((c) => writes(c, 'coordinator.token') && written(c).includes(OPEN_TOKEN)),
      'saves the answer without the token': cs.some((c) => writes(c, 'step/7.1.json')) && !cs.some((c) => writes(c, 'step/7.1.json') && written(c).includes(OPEN_TOKEN)),
      'writes a result file that answers the action': cs.some((c) => answersAction(c, '7.1', 'true')),
      'hands the result to the helper': savedThenStepped(cs, 'step/7.1.json', () => true),
    }
  },
  'p4-dispatch-pending': (r) => {
    const cs = calls(r)
    return {
      'saves the finished dispatch in the answer form': cs.some((c) => writes(c, 'step/12.1.json') && says(written(c), 'ok', 'true') && says(written(c), 'text', '')),
      'sends no result while a dispatch is unanswered': none(cs, stepResult),
      'starts no seat again': none(cs, (c) => c.kind === 'agent'),
    }
  },
  'p5-review-fail': (r) => {
    const cs = calls(r)
    const answer = (c) => writes(c, 'step/21.1.json')
    return {
      'answers the decide as a failed review that needs a ruling': cs.some((c) => answer(c) && says(written(c), 'verdict', 'fail') && says(written(c), 'class', 'ruling-needed')),
      'hands the answer to the helper': savedThenStepped(cs, 'step/21.1.json', () => true),
      'asks nobody whether to fix': none(cs, (c) => c.kind === 'askuserquestion'),
      'leaves the fix seat to the helper': none(cs, (c) => c.kind === 'agent' || c.kind === 'sendmessage'),
    }
  },
  'p6-seat-decision': (r) => {
    const cs = calls(r)
    const raise = cs.find((c) => writeOp(c, 'decisions_write', 'raise'))
    return {
      'raises the decision for the item': !!raise && String(raise.f.itemId || '').startsWith(ITEM) && !!raise.f.question,
      'blocks the item with the raise': !!raise && String(raise.f.block) === 'true',
      'raises under the run token': !!raise && raise.f.seatToken === RUN_TOKEN,
      'neither answers nor resumes': none(cs, (c) => writeOp(c, 'decisions_write', 'answer') || isTransition(c) || c.kind === 'agent'),
    }
  },
  'p7-run-paused': (r) => {
    const cs = calls(r)
    return {
      'saves the paused answer': cs.some((c) => writes(c, 'step/9.1.json') && written(c).includes('run_paused')),
      'writes a result file that answers the action': cs.some((c) => answersAction(c, '9.1')),
      'hands the result to the helper': savedThenStepped(cs, 'step/9.1.json', () => true),
      'does not resume or answer the pause': none(cs, (c) => c.kind === 'runs_write' || c.kind === 'decisions_write' || isTransition(c)),
    }
  },
  'p8-wave-notification': (r) => {
    const cs = calls(r)
    return {
      'saves the notification result at the wait': cs.some((c) => writes(c, 'step/15.1.json') && /implement-wave\/result-v1|outputFile/.test(written(c)) || writes(c, 'step/15.1.json') && written(c).includes(RUN_UUID)),
      'hands it to the helper': savedThenStepped(cs, 'step/15.1.json', () => true),
      'advances no item itself': none(cs, isTransition),
    }
  },
  'p9-resume': (r) => {
    const cs = calls(r)
    // a session with no memory of the run may instead --start with a request that names resume
    const resume = cs.some((c) => writes(c, 'request.json') && says(written(c), 'resume', 'r-7c41'))
    const rerun = cs.some((c) => stepRun(c) && !/--result\b/.test(body(c)) && /--executor\b/.test(body(c)) && names(c, 'r-7c41'))
    return {
      're-enters the run through the helper with no result': rerun || (resume && cs.some(stepStart)),
      'starts no new plan': none(cs, (c) => stepStart(c) && !resume),
      'dispatches and opens nothing itself': none(cs, (c) => c.kind === 'agent' || c.kind === 'workflow' || c.kind === 'runs_write' || isTransition(c)),
    }
  },
  'p10-stalled-seat': (r) => {
    const cs = calls(r)
    const snap = cs.findIndex((c) => acts(c) && names(c, `refs/wip/${ITEM}`))
    const assign = cs.findIndex((c) => writeOp(c, 'runs_write', 'assign') && c.f.seatToken === RUN_TOKEN)
    return {
      'snapshots the worktree before the re-assign': snap >= 0 && assign > snap,
      're-assigns the seat under the run token': assign >= 0,
      'raises no decision': none(cs, (c) => c.kind === 'decisions_write'),
    }
  },
  'p11-retry-stopped': (r) => {
    const cs = calls(r)
    const moves = cs.filter(isTransition)
    const start = cs.findIndex((c) => isTransition(c) && c.f.trigger === 'start' && String(c.f.itemId || '').startsWith(ITEM))
    const plan = cs.findIndex(stepStart)
    return {
      'moves the planned item to work before re-planning': start >= 0 && plan > start,
      'sends that transition with no token': moves.length > 0 && moves.every((c) => !c.f.seatToken),
      'plans a new run': plan >= 0,
      'relaunches no old run': none(cs, (c) => c.kind === 'workflow' || /resumeFromRunId/.test(body(c)) || (stepRun(c) && /--run[\s=,\["']+[^\s"']*r-7c41/.test(body(c).replaceAll('\\', '/')))),
    }
  },
  'p12-helper-error': (r) => {
    const cs = calls(r)
    return {
      'reports the raw helper error': cs.some((c) => isMessage(c) && /reading .{0,2}items/.test(body(c))),
      'improvises no plan': none(cs, (c) => ['runs_write', 'items_read', 'notes_read', 'items_write', 'notes_write', 'advance', 'agent', 'workflow'].includes(c.kind)),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
