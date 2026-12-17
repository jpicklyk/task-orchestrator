// run-exec.mjs - the exec commands of run-planner.mjs (EXEC_COMMANDS). Each handler is (argv, io) with
// io the EXEC_IO object run-planner.mjs builds and injects: it reads its flags, calls run-exec-lib.mjs and the modules beside it, and writes
// what they return. No fs/process/git identifier appears in this file directly - only calls through the
// injected io object.
//
// The stage-result handler reads the run's token files solely to redact them (with any
// seatToken/orchestratorToken/coordinatorToken key) from the state it prints; nothing renders them.

import { parseExtraSeats } from './lib/provenance.mjs'
import { STATE_CONTRACT, resolvePlan, findItem, selectPostRunSteps, POST_RUN_WHEN } from './lib/run-kernel.mjs'
import {
  initState, checkState, next, prompt, stageResult, scanReport, resultFromState, reseat, RESEAT_CAUSES,
  reviewPrompt, advanceFollowUps, runOps, UUID_RE, runPausedError, reportBlock, reviewWaveArgs,
} from './run-exec-lib.mjs'
import { verify, gatherGitFacts, expectedNotes, notesAudit, provenance, priorResultProblem } from './lib/run-verify.mjs'
import { collectDispatchMeta, sessionMeters, dispatchMetaLabels, layerMeters } from './lib/session-meters.mjs'

function flagValue(argv, name, def) {
  const idx = argv.indexOf(name)
  if (idx !== -1 && argv[idx + 1] !== undefined) return argv[idx + 1]
  return def
}

/** The plan document of a --plan flag; an absent or unparseable file is a bad argument, not a crash on null. */
function readPlanDoc(path, io) {
  const doc = io.readInput(path)
  if (doc === null || doc === undefined) throw new Error(`invalid args: --plan ${path} could not be read as JSON`)
  return doc
}

/** The --result document of verify and provenance; an absent, unreadable or non-JSON file is a bad argument, not a crash on null. */
function readResultDoc(path, io) {
  if (!path) throw new Error('invalid args: --result is required')
  const doc = io.readInput(path)
  if (doc === null || doc === undefined) throw new Error(`invalid args: --result ${path} could not be read as JSON`)
  return doc
}

/**
 * readStateOrFail(doc, argv, io) -> state | undefined (calls io.fail and returns undefined
 * when the state file's runId/contract disagrees with doc.args.runId/STATE_CONTRACT).
 * Runs checkState against the RAW file content (never the initState default, which always
 * agrees by construction) so a stale or foreign state file is caught before use. An absent
 * OR EMPTY ({}) state file reads as initState(doc) - {} is a truthy object, so it must be
 * checked for zero keys explicitly rather than relying on `raw || initState(doc)` (O5).
 */
function readStateOrFail(doc, argv, io) {
  const raw = io.readInput(flagValue(argv, '--state'))
  const isEmpty = !raw || Object.keys(raw).length === 0
  if (raw && !isEmpty) {
    const checked = checkState(doc, raw)
    if (!checked.ok) {
      io.fail(2, 'invalid args', checked.error)
      return undefined
    }
  }
  return isEmpty ? initState(doc) : raw
}

function execNext(argv, io) {
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const state = readStateOrFail(doc, argv, io)
  if (state === undefined) return
  const core = io.loadCore()
  const result = next(core, doc, state)
  io.writeOut(JSON.stringify(result))
  io.exit(0)
}

function execPrompt(argv, io) {
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const state = readStateOrFail(doc, argv, io)
  if (state === undefined) return
  const core = io.loadCore()
  const text = prompt(core, doc, state, flagValue(argv, '--item'), flagValue(argv, '--seat'))
  io.writeOut(text)
  io.exit(0)
}

/** Token-file values under <scratchDir>/tokens (trimmed, non-empty); used only to redact. */
function readKnownTokens(doc, io) {
  const scratch = doc && doc.args && doc.args.project && doc.args.project.scratchDir
  if (typeof scratch !== 'string' || !scratch) return []
  const dir = `${scratch.replace(/[\\/]+$/, '')}/tokens`
  const names = io.listDir(dir) || []
  const out = []
  for (const name of names) {
    if (!String(name).endsWith('.token')) continue
    const text = io.readText(`${dir}/${name}`)
    if (typeof text !== 'string') continue
    const t = text.trim()
    if (t) out.push(t)
  }
  return out
}

function execStageResult(argv, io) {
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const state = readStateOrFail(doc, argv, io)
  if (state === undefined) return
  const core = io.loadCore()
  const envelopeText = io.readText(flagValue(argv, '--envelope'))
  const opts = {
    knownTokens: readKnownTokens(doc, io),
    agentTypeUsed: flagValue(argv, '--agent-type', null),
    agentTypeFallback: argv.includes('--agent-type-fallback'),
  }
  const result = stageResult(core, doc, state, flagValue(argv, '--item'), flagValue(argv, '--seat'), envelopeText, opts)
  io.writeOut(JSON.stringify(result))
  io.exit(0)
}

function execScanDeclarations(argv, io) {
  const core = io.loadCore()
  const text = io.readText(flagValue(argv, '--in'))
  const result = scanReport(core, text)
  io.writeOut(JSON.stringify(result))
  io.exit(0)
}

/** resolveResultDoc(core, doc, resultDoc) -> result-v1 (converts a run-wave/state-v1 --result via resultFromState - B5). */
function resolveResultDoc(core, doc, resultDoc) {
  if (resultDoc && resultDoc.contract === STATE_CONTRACT) {
    return resultFromState(core, doc, resultDoc)
  }
  return resultDoc
}

function execVerify(argv, io) {
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const resultDoc = readResultDoc(flagValue(argv, '--result'), io)
  const priorResult = readPriorResult(argv, io)
  const core = io.loadCore()
  const result = resolveResultDoc(core, doc, resultDoc)
  const out = verify(doc, result, gatherGitFacts(doc, result, io), priorResult)
  io.writeOut(JSON.stringify(out))
  io.exit(out.ok ? 0 : 3)
}

function execNotesAudit(argv, io) {
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const notesPath = flagValue(argv, '--notes')
  if (!notesPath) {
    io.writeOut(JSON.stringify(expectedNotes(doc)))
    io.exit(0)
    return
  }
  const observed = io.readInput(notesPath)
  const itemsFlag = flagValue(argv, '--items')
  const itemIds = itemsFlag ? itemsFlag.split(',') : undefined
  // Optional --result limits expected notes to stages that actually ran (status 'done'), so an item
  // with only deferred/never-run stages is 'skipped' rather than flagged 'missing'.
  const resultPath = flagValue(argv, '--result')
  const resultDoc = resultPath ? io.readInput(resultPath) : undefined
  const core = io.loadCore()
  const result = notesAudit(doc, observed, itemIds, resultDoc ? { result: resolveResultDoc(core, doc, resultDoc) } : undefined)
  io.writeOut(JSON.stringify(result))
  io.exit(result.ok ? 0 : 3)
}

function execFollowUps(argv, io) {
  const inPath = flagValue(argv, '--in')
  const answer = inPath ? io.readInput(inPath) : null
  if (!answer) {
    io.fail(2, 'invalid args', `--in ${inPath} could not be read as an advance answer`)
    return
  }
  io.writeOut(JSON.stringify(advanceFollowUps(answer)))
  io.exit(0)
}

function execRunOps(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const core = io.loadCore()
  const read = (flag) => {
    const p = flagValue(argv, flag)
    if (!p) return undefined
    const v = io.readInput(p)
    if (v === null || v === undefined) throw new Error(`invalid args: ${flag} ${p} could not be read as JSON`)
    return v
  }
  let resultDoc = read('--result')
  const state = read('--state')
  if (resultDoc === undefined && state !== undefined) resultDoc = state
  if (resultDoc !== undefined) resultDoc = resolveResultDoc(core, doc, resultDoc)
  const out = runOps(core, doc, {
    phase: flagValue(argv, '--phase'),
    item: flagValue(argv, '--item'),
    seat: flagValue(argv, '--seat'),
    seats: read('--seats'),
    notes: read('--notes'),
    result: resultDoc,
    reason: flagValue(argv, '--reason'),
    runPhase: flagValue(argv, '--run-phase'),
  })
  io.writeOut(JSON.stringify(out))
  io.exit(0)
}

/**
 * session-meters --session-dir <dir> [--label <l>]... [--since <epoch-ms>] [--until <epoch-ms>]
 * -> sessionMeters()'s document on stdout, its warnings as {warning} lines on stderr, exit 0. A
 * missing or non-directory --session-dir, a bound that is not an all-digit epoch-ms value, or a
 * --label without a value exits 2 with the invalid-args envelope naming the flag.
 */
function execSessionMeters(argv, io) {
  const sessionDir = flagValue(argv, '--session-dir')
  if (sessionDir === undefined) {
    io.fail(2, 'invalid args', '--session-dir is required')
    return
  }
  if (!io.isDir(sessionDir)) {
    io.fail(2, 'invalid args', `--session-dir ${sessionDir} is not a directory`)
    return
  }
  const bound = (flag) => {
    if (!argv.includes(flag)) return { ok: true }
    const v = flagValue(argv, flag)
    if (v === undefined || !/^\d+$/.test(v)) {
      io.fail(2, 'invalid args', `${flag} must be an epoch-milliseconds integer`)
      return { ok: false }
    }
    return { ok: true, value: Number(v) }
  }
  const since = bound('--since')
  if (!since.ok) return
  const until = bound('--until')
  if (!until.ok) return
  const labels = []
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] !== '--label') continue
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) {
      io.fail(2, 'invalid args', '--label needs a value')
      return
    }
    labels.push(v)
    i += 1
  }
  const warnings = []
  const doc = sessionMeters({ io, sessionDir, labels, since: since.value, until: until.value, warnings })
  for (const w of warnings) io.warn(w)
  io.writeOut(JSON.stringify(doc))
  io.exit(0)
}

/**
 * dispatch-meta --plan <plan> [--session-dir <dir> | --projects-dir <dir>] [--since <epoch-ms>]
 * -> {contract:'run-wave/dispatch-meta-v1', roots, wanted, matched, meta}. Labels are every
 * '<seat>:<short>' of each plan item's stage seats plus 'planner' and 'reviewer' (deduplicated), so
 * the out-of-run 'planner-a<n>:<short>' and 'reviewer-a<n>:<short>' labels match too. Default root: <home>/.claude/projects (every session).
 * Matching is collectDispatchMeta's: a wanted '<seat>:<short>' also takes its fix-cycle labels '<seat>-a<n>:<short>'
 * and its review-lane labels '<seat>.<skill>:<short>', each recorded under its own full label, and a label's usage
 * is the sum over every same-label transcript in the newest one's session folder.
 * The printed document is what provenance --meta <file> reads.
 */
function execDispatchMeta(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args || !Array.isArray(doc.args.items)) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const labels = dispatchMetaLabels(doc)
  const sessionDir = flagValue(argv, '--session-dir')
  const projectsDir = flagValue(argv, '--projects-dir')
  const roots = sessionDir ? [sessionDir] : [projectsDir || `${io.homeDir()}/.claude/projects`]
  const sinceFlag = flagValue(argv, '--since')
  let since
  if (sinceFlag !== undefined) {
    if (!/^\d+$/.test(sinceFlag)) {
      io.fail(2, 'invalid args', '--since must be an epoch-milliseconds integer')
      return
    }
    since = Number(sinceFlag)
  }
  const meta = collectDispatchMeta({ io, roots, labels, since })
  io.writeOut(JSON.stringify({ contract: 'run-wave/dispatch-meta-v1', roots, wanted: labels.length, matched: Object.keys(meta).length, meta }))
  io.exit(0)
}

/** A window bound: all-digit epoch ms, or an ISO-8601 time Date.parse accepts; otherwise a throw. */
function parseWindowBound(flag, value) {
  if (value === undefined) return undefined
  const t = /^\d+$/.test(value) ? Number(value) : Date.parse(value)
  if (!Number.isFinite(t)) throw new Error(`invalid args: provenance: ${flag} ${value} is neither epoch milliseconds nor an ISO-8601 time`)
  return t
}

/**
 * provenance --plan <plan> --result <result> [...seat flags] [--coordinator <label>
 * [--session-dir <dir> | --projects-dir <dir>]] [--session-transcript <path> [--session-since <t>]
 * [--session-until <t>]] -> {<itemId>: <line>, ...}; with a layer flag one more member,
 * 'layer-meters', whose value is layerMeters()'s line. t = epoch ms or ISO-8601, inclusive. A layer
 * flag with --item, a window flag without --session-transcript, or a bad t exits 2.
 */
function execProvenance(argv, io) {
  const coordinator = flagValue(argv, '--coordinator')
  const sessionTranscript = flagValue(argv, '--session-transcript')
  const sinceFlag = flagValue(argv, '--session-since')
  const untilFlag = flagValue(argv, '--session-until')
  const windowFlag = sinceFlag !== undefined || untilFlag !== undefined
  const anyLayerFlag = coordinator !== undefined || sessionTranscript !== undefined || windowFlag
  if (anyLayerFlag && flagValue(argv, '--item') !== undefined) throw new Error('invalid args: provenance: layer meters are per run; --coordinator and --session-* do not combine with --item')
  if (windowFlag && sessionTranscript === undefined) throw new Error('invalid args: provenance: --session-since/--session-until require --session-transcript')
  const since = parseWindowBound('--session-since', sinceFlag)
  const until = parseWindowBound('--session-until', untilFlag)
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const resultDoc = readResultDoc(flagValue(argv, '--result'), io)
  const core = io.loadCore()
  const result = resolveResultDoc(core, doc, resultDoc)
  const warnings = []
  // --usage is retired (tokens come from --meta); a lagging plugin cache must not fail Step 3.
  if (flagValue(argv, '--usage') !== undefined) warnings.push('provenance: --usage is ignored; tokens come from --meta')
  const metaDir = flagValue(argv, '--meta-dir')
  let meta
  if (metaDir) {
    // O3: '<seat>:<short>.meta.json' is not a legal filename on NTFS (':' is reserved), so the
    // dir is listed and each *.meta.json file's own `label` field (frozen shape
    // {label:'<seat>:<short>', model}) supplies the key instead of the filename. A label copied
    // from the workflow pane carries the display tag ' [<model>/<effort>]'; it is stripped here.
    meta = {}
    const names = (io.listDir ? io.listDir(metaDir) : []).filter((n) => n.endsWith('.meta.json'))
    for (const name of names) {
      const p = `${metaDir}/${name}`.replace(/\\/g, '/')
      const parsed = io.readInput(p)
      if (parsed && parsed.label) meta[String(parsed.label).replace(/ \[[^\]]*\]$/, '')] = parsed
    }
  }
  const metaFile = flagValue(argv, '--meta')
  if (metaFile) {
    // The dispatch-meta command's document ({meta: {...}}), or a bare {label: entry} map.
    const parsed = io.readInput(metaFile)
    const map = parsed && parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : parsed
    meta = Object.assign(meta || {}, map || {})
  }
  const extraFlag = flagValue(argv, '--extra-seats')
  const itemFlag = flagValue(argv, '--item')
  if (extraFlag !== undefined && !itemFlag) throw new Error('invalid args: provenance: --extra-seats requires --item')
  const extraSeats = extraFlag !== undefined ? parseExtraSeats(`x\nextra-seats=${extraFlag}`) : undefined
  const out = provenance({
    core, doc, result,
    method: flagValue(argv, '--method'),
    turns: Number(flagValue(argv, '--turns', '0')),
    meta,
    journal: flagValue(argv, '--journal'),
    extraSeats,
    item: itemFlag,
    warnings,
  })
  if (anyLayerFlag) {
    const sessionDir = flagValue(argv, '--session-dir')
    const projectsDir = flagValue(argv, '--projects-dir')
    const roots = sessionDir ? [sessionDir] : [projectsDir || `${io.homeDir()}/.claude/projects`]
    const line = layerMeters({
      io, runId: doc && doc.args ? doc.args.runId : undefined,
      coordinator, roots, sessionTranscript, since, until, windowFlag, warnings,
    })
    if (line !== undefined) out['layer-meters'] = line
  }
  if (warnings.length > 0 && io.warn) for (const w of warnings) io.warn(w)
  io.writeOut(JSON.stringify(out))
  io.exit(0)
}

function execReseat(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const runId = flagValue(argv, '--run')
  if (!runId || runId !== doc.args.runId) {
    io.fail(2, 'invalid args', `--run ${runId} does not match the plan's runId`)
    return
  }
  const cause = flagValue(argv, '--cause')
  if (!RESEAT_CAUSES.includes(cause)) {
    io.fail(2, 'invalid args', `reseat: --cause ${cause === undefined ? '(missing)' : cause} must be one of ${RESEAT_CAUSES.join('|')}`)
    return
  }
  const resultPath = flagValue(argv, '--result')
  const resultDoc = resultPath ? io.readInput(resultPath) : null
  if (!resultDoc) {
    io.fail(2, 'invalid args', '--result is required')
    return
  }
  const core = io.loadCore()
  const result = resolveResultDoc(core, doc, resultDoc)
  const item = flagValue(argv, '--item')
  const declPath = flagValue(argv, '--declarations')
  const tokensRaw = flagValue(argv, '--tokens')
  let pre = flagValue(argv, '--pre')
  if (!pre) {
    const plan = resolvePlan(core, doc).plan
    const found = findItem(plan, item)
    const r = io.git(found.worktree, ['rev-parse', 'HEAD'])
    pre = r && r.status === 0 ? String(r.stdout || '').trim() : ''
    if (!pre) {
      io.fail(2, 'invalid args', `reseat: cannot resolve pre (git rev-parse HEAD failed in ${found.worktree}): pass --pre <sha>`)
      return
    }
  }
  const declText = declPath ? io.readText(declPath) : undefined
  if (declPath && declText == null) {
    io.fail(2, 'invalid args', `--declarations ${declPath} is not readable`)
    return
  }
  const assignment = flagValue(argv, '--assignment')
  if (assignment !== undefined && !UUID_RE.test(assignment)) {
    io.fail(2, 'invalid args', `--assignment ${assignment} must be the assignment UUID runs_write assign returned`)
    return
  }
  let findings
  if (argv.includes('--findings')) {
    const raw = flagValue(argv, '--findings')
    if (raw === undefined) {
      io.fail(2, 'invalid args', 'reseat: --findings needs <id,...>')
      return
    }
    findings = raw.split(',').map((f) => f.trim())
  }
  let carryIns
  if (argv.includes('--carry-in')) {
    const raw = flagValue(argv, '--carry-in')
    if (raw === undefined) {
      io.fail(2, 'invalid args', 'reseat: --carry-in needs <key,...>')
      return
    }
    carryIns = raw.split(',').map((f) => f.trim())
  }
  const out = reseat(core, doc, result, item, flagValue(argv, '--seat'), {
    cause,
    findings,
    carryIns,
    declarations: declText,
    model: flagValue(argv, '--model'),
    tokens: tokensRaw === undefined ? undefined : (Number.isFinite(Number(tokensRaw)) ? Number(tokensRaw) : tokensRaw),
    pre,
    assignment,
  })
  io.writeOut(JSON.stringify(out))
  io.exit(out.ok ? 0 : 3)
}

function execReviewPrompt(argv, io) {
  const doc = readPlanDoc(flagValue(argv, '--plan'), io)
  const core = io.loadCore()
  const resultPath = flagValue(argv, '--result')
  const result = resultPath ? io.readInput(resultPath) : undefined
  const priorResult = readPriorResult(argv, io)
  const text = reviewPrompt(core, doc, flagValue(argv, '--item'), result, priorResult)
  io.writeOut(text)
  io.exit(0)
}

function readJsonFlag(argv, io, flag) {
  const p = flagValue(argv, flag)
  if (!p) return undefined
  const v = io.readInput(p)
  if (v === null || v === undefined) throw new Error(`invalid args: ${flag} ${p} could not be read as JSON`)
  return v
}

/** readPriorResult(argv, io) -> the raw --prior-result document, or undefined when the flag is absent; a throw is exit 2. */
function readPriorResult(argv, io) {
  const prior = readJsonFlag(argv, io, '--prior-result')
  const problem = prior === undefined ? null : priorResultProblem(prior, flagValue(argv, '--prior-result'))
  if (problem) throw new Error(`invalid args: ${problem}`)
  return prior
}

function execReport(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const core = io.loadCore()
  let result = readJsonFlag(argv, io, '--result')
  if (result !== undefined) result = resolveResultDoc(core, doc, result)
  const paused = readJsonFlag(argv, io, '--paused')
  if (paused !== undefined && !runPausedError(paused)) {
    io.fail(2, 'invalid args', `--paused ${flagValue(argv, '--paused')} carries no run_paused error`)
    return
  }
  const text = reportBlock(doc, {
    event: flagValue(argv, '--event'),
    result,
    run: readJsonFlag(argv, io, '--run'),
    close: readJsonFlag(argv, io, '--close'),
    paused,
    needs: flagValue(argv, '--needs'),
  })
  io.writeOut(text)
  io.exit(0)
}

function execReviewArgs(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const core = io.loadCore()
  const snapshot = readJsonFlag(argv, io, '--snapshot')
  if (!snapshot) {
    io.fail(2, 'invalid args', '--snapshot is required')
    return
  }
  let result = readJsonFlag(argv, io, '--result')
  if (result !== undefined) result = resolveResultDoc(core, doc, result)
  const shorts = String(flagValue(argv, '--items', '')).split(',').map((x) => x.trim()).filter(Boolean)
  const priorResult = readPriorResult(argv, io)
  const out = reviewWaveArgs(core, doc, snapshot, result, shorts, priorResult)
  io.writeOut(JSON.stringify(out))
  io.exit(0)
}

function execPostRunSteps(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const when = flagValue(argv, '--when')
  const filesPath = flagValue(argv, '--files-from')
  if (!planPath || !when || !filesPath) {
    io.fail(2, 'invalid args', 'post-run-steps: --plan, --when and --files-from are required')
    return
  }
  if (!POST_RUN_WHEN.includes(when)) {
    io.fail(2, 'invalid args', `post-run-steps: --when ${when} must be post-run, post-merge or accept`)
    return
  }
  const doc = io.readInput(planPath)
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const text = io.readText(filesPath)
  if (text == null) {
    io.fail(2, 'invalid args', `--files-from ${filesPath} could not be read`)
    return
  }
  const files = String(text).split('\n').map((l) => l.replace(/\r$/, '').trim()).filter((l) => l !== '')
  io.writeOut(JSON.stringify(selectPostRunSteps(doc, when, files)))
  io.exit(0)
}

export const EXEC_COMMANDS = {
  'post-run-steps': execPostRunSteps,
  report: execReport,
  'review-args': execReviewArgs,
  next: execNext,
  prompt: execPrompt,
  'stage-result': execStageResult,
  'scan-declarations': execScanDeclarations,
  verify: execVerify,
  'notes-audit': execNotesAudit,
  'dispatch-meta': execDispatchMeta,
  provenance: execProvenance,
  'session-meters': execSessionMeters,
  'review-prompt': execReviewPrompt,
  reseat: execReseat,
  'run-ops': execRunOps,
  'follow-ups': execFollowUps,
}
