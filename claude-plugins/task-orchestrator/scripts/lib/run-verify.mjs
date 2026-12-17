// run-verify.mjs - the audit of a finished run: git verification of each item's commits against the files it
// owns, the notes audit, the provenance line, the owned-file diff a reviewer reads, and the prior result a
// resumed run reads back.
//
// Pure except gatherGitFacts and discoverPriorResult, which call only the injected io. provenance and
// ownedDiffCommand take the loaded core (scripts/lib/wave-core.mjs) to resolve the plan; nothing else here
// takes one. Its one file read is the core region that wave-core's relativizePath and normalizePath load once
// per process.

import { formatProvenance, formatExtraSeats, formatReviewFail } from '../provenance-lib.mjs'
import { hasSeatLine, subjectTag } from '../../hooks/lib/parsed-formats.mjs'
import { STATE_CONTRACT, resolvePlan, findItem, itemRootsOf, appliesToMatch } from './run-kernel.mjs'
// relativizePath and normalizePath are the core's own copies (verify takes no core parameter).
import { relativizePath, normalizePath } from './wave-core.mjs'

// ---------------------------------------------------------------------------------------
// Ownership matching (verify): root-relative normalization, directory and glob ownership.
// ---------------------------------------------------------------------------------------

const HEX_SHA_RE = /^[0-9a-f]{7,40}$/

function isGlob(entry) {
  return entry.includes('*') || entry.includes('?')
}

/** Empty, still absolute, or containing a '..' segment: not a repo-relative location. */
export function isUnrooted(rel) {
  return !rel || /^\//.test(rel) || /^[a-z]:\//i.test(rel) || rel.split('/').includes('..')
}

/** Double-quotes a pathspec for a POSIX shell, escaping the characters still live inside quotes. */
function shellQuote(s) {
  return '"' + s.replace(/(["\\$`])/g, '\\$1') + '"'
}

/** globToRegExp: '**' = any number of segments, '*' = within one segment, '?' = one non-'/' char. */
function globToRegExp(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          re += '(?:.*/)?'
        } else {
          re += '.*'
        }
      } else {
        re += '[^/]*'
      }
    } else if (ch === '?') {
      re += '[^/]'
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${re}$`)
}

/** makeOwner(entries, roots) -> {exact:Set, owns(f), ownsExact(f)}; entries are raw declared paths. */
function makeOwner(entries, roots) {
  const exact = new Set()
  const globs = []
  for (const raw of entries) {
    const e = relativizePath(raw, roots)
    if (!e) continue
    if (isGlob(e)) globs.push(globToRegExp(e))
    else exact.add(e)
  }
  return {
    exact,
    ownsExact: (f) => exact.has(f),
    owns(f) {
      if (exact.has(f)) return true
      for (const d of exact) if (f.startsWith(d + '/')) return true
      return globs.some((g) => g.test(f))
    },
  }
}

// ---------------------------------------------------------------------------------------
// Planner output and the prior result
// ---------------------------------------------------------------------------------------

function outputForStageId(resultItem, argItem, outputId) {
  const stage = argItem.stages.find((s) => s.output === outputId)
  if (!stage) return null
  return resultItem.outputs ? resultItem.outputs[stage.seat] : undefined
}

/**
 * plannerOutputFor(resultItem, argItem, priorResult) -> the item's planner-v1 output or null.
 * A planner-v1 stage in this plan wins, even when its output is missing. Without one (a re-plan of
 * a retried item) an earlier run's result is read: priorResult is a raw implement-wave/result-v1
 * (the same-id item, outputs by seat) or run-wave/state-v1 (keys '<short>:<seat>'); a candidate is
 * an output of a done stage that carries a mainFiles array. Exactly one candidate is used; none or
 * several give null, and any other document gives null.
 */
export function plannerOutputFor(resultItem, argItem, priorResult) {
  if (argItem.stages.some((s) => s.output === 'planner-v1')) return outputForStageId(resultItem, argItem, 'planner-v1')
  if (!priorResult || typeof priorResult !== 'object') return null
  const hasMainFiles = (o) => !!o && typeof o === 'object' && Array.isArray(o.mainFiles)
  const found = []
  if (priorResult.contract === 'implement-wave/result-v1') {
    const prior = (priorResult.items || []).find((r) => r && r.id === argItem.id)
    for (const st of (prior && prior.stages) || []) {
      const out = prior.outputs ? prior.outputs[st.seat] : undefined
      if (st.status === 'done' && hasMainFiles(out)) found.push(out)
    }
  } else if (priorResult.contract === STATE_CONTRACT) {
    const prefix = `${argItem.short}:`
    for (const key of Object.keys(priorResult.stages || {})) {
      if (!key.startsWith(prefix)) continue
      const out = priorResult.outs ? priorResult.outs[key] : undefined
      if (priorResult.stages[key] && priorResult.stages[key].status === 'done' && hasMainFiles(out)) found.push(out)
    }
  }
  return found.length === 1 ? found[0] : null
}

/**
 * discoverPriorResult(io, runDir, doc) -> a run-wave/state-v1 document carrying the planner outputs of
 * the plan items that have no planner-v1 stage, taken from the sibling run folders of runDir (the
 * folders of earlier runs under the same parent), or undefined when none is found. A sibling's
 * result.json and state.json each count as one earlier document (plannerOutputFor: exactly one done
 * stage with mainFiles); an item that more than one sibling answers for is left out, so it still fails
 * closed. Callers use it only when no --prior-result was given.
 */
export function discoverPriorResult(io, runDir, doc) {
  const items = ((doc && doc.args && doc.args.items) || []).filter((it) => !it.stages.some((s) => s.output === 'planner-v1'))
  if (!items.length || typeof io.listDir !== 'function') return undefined
  const norm = String(runDir).replace(/\\/g, '/').replace(/\/+$/, '')
  const cut = norm.lastIndexOf('/')
  if (cut < 1) return undefined
  const parent = norm.slice(0, cut)
  const own = norm.slice(cut + 1)
  const docs = []
  for (const name of io.listDir(parent) || []) {
    if (name === own) continue
    for (const file of ['result.json', 'state.json']) {
      let parsed
      try {
        parsed = JSON.parse(String(io.readText(`${parent}/${name}/${file}`) || '').replace(/^\uFEFF/, ''))
      } catch {
        continue
      }
      if (parsed && typeof parsed === 'object') docs.push(parsed)
    }
  }
  const stages = {}
  const outs = {}
  for (const item of items) {
    // one run holds the same output in both its files, so identical outputs count once
    const byText = new Map()
    for (const d of docs) {
      const out = plannerOutputFor({ stages: [], outputs: {} }, item, d)
      if (out) byText.set(JSON.stringify(out), out)
    }
    const found = [...byText.values()]
    if (found.length !== 1) continue
    const key = `${item.short}:planner`
    stages[key] = { status: 'done' }
    outs[key] = found[0]
  }
  return Object.keys(outs).length ? { contract: STATE_CONTRACT, stages, outs } : undefined
}

// ---------------------------------------------------------------------------------------
// Git verification (pure over gitFacts, no core)
// ---------------------------------------------------------------------------------------

/**
 * parseGitLog(text) -> [{sha, subject, body, files:[]}] oldest-first.
 * Parses `git -c core.quotepath=false log --reverse --topo-order --format=%H%x1f%s%x1f%b%x1e --name-only <range>`
 * output (a path git still C-quotes, one holding '"', '\', a tab or a newline, stays quoted). --name-only prints each commit's changed-file list AFTER that commit's format
 * block, so splitting on the record separator (\x1e) alone puts commit N's file list at the
 * START of the (N+1)-th chunk, ahead of commit N+1's own %H%x1f header - attributing files to
 * the wrong commit if read naively. \x1f (unit separator) cannot occur in a real subject/body/
 * path, so the FIRST '<40 lowercase hex>\x1f' match in a chunk unambiguously locates the next
 * commit's header; everything before it in that chunk is the PRIOR commit's file list.
 */
export function parseGitLog(text) {
  if (!text) return []
  const HEADER_RE = /([0-9a-f]{40})\x1f([^\x1f]*)\x1f([\s\S]*)/
  const records = String(text).split('\x1e')
  const commits = []

  const attachFiles = (commit, filesText) => {
    if (!commit || !filesText) return
    const files = filesText.split('\n').map((s) => s.trim()).filter(Boolean)
    if (files.length > 0) commit.files = commit.files.concat(files)
  }

  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (i === 0) {
      const m = HEADER_RE.exec(record)
      if (m) commits.push({ sha: m[1], subject: m[2], body: m[3], files: [] })
      continue
    }
    const m = HEADER_RE.exec(record)
    if (m) {
      const filesText = record.slice(0, m.index)
      attachFiles(commits[commits.length - 1], filesText)
      commits.push({ sha: m[1], subject: m[2], body: m[3], files: [] })
    } else {
      // Trailing record: no embedded header (end of the range) - the whole thing is the LAST
      // parsed commit's file list.
      attachFiles(commits[commits.length - 1], record)
    }
  }

  return commits
}

/**
 * attributeCommits(itemCommits, writingStages) -> Map<seat, {commits, indices}>.
 * itemCommits is this item's commits, oldest-first; writingStages is argItem.stages filtered
 * to stage.writes, in stage order, each `{seat, commits:{pre,post}}` (post resolved via
 * gitFacts; missing/unresolved post -> that stage gets an empty range here - the "missing sha"
 * finding is raised separately). Attribution order (frozen, B2'):
 *   (1) TRAILER: a commit whose body has a Seat line for one of writingStages' seats
 *       (hasSeatLine: one line exactly `Seat: <seat>`, optionally `-a<n>`, n >= 1 with no
 *       leading zero, then only spaces, tabs or a carriage return) belongs to that seat's
 *       stage, regardless of position. This is a pure, position-
 *       independent scan - a commit whose trailer names a stage that structurally falls
 *       earlier or later than its neighbours is still attributed by the trailer text, which
 *       is exactly what lets the pre-existing "test-author commit <sha7> precedes
 *       implementer" check (checkCommitOrder, below) fire instead of a false ownership finding: the
 *       trailer still says which seat wrote it, so ownership is correct even when the ORDER
 *       is wrong.
 *   (2) POSITIONAL (only for commits rule 1 did not already claim for ANY seat): every commit
 *       in `(preIdx, postIdx]` when this stage's `pre` resolves to a real commit in
 *       itemCommits (the normal case - it equals the prior writing stage's real `post`); else
 *       `[firstUnattributed, postIdx]`, where `firstUnattributed` is one past the highest
 *       index any EARLIER-processed writing stage claimed (0 for the first writing stage) -
 *       this is what correctly sweeps MULTIPLE untrailed/mistrailed commits made by the first
 *       writing stage before its own `pre` (the wave's baseSha, excluded from a `baseSha..HEAD`
 *       log) into that stage, rather than attributing only its final `post` commit.
 *   (3) The stage's returned `commits` is the union of (1) and (2), sorted by position;
 *       ownership/trailer-presence checks in checkCommitOwnership run over that union.
 */
function attributeCommits(itemCommits, writingStages) {
  const seatSet = new Set(writingStages.map((s) => s.seat))
  const trailerSeatByIdx = new Map()
  itemCommits.forEach((c, idx) => {
    for (const seat of seatSet) {
      if (hasSeatLine(c.body, seat)) {
        trailerSeatByIdx.set(idx, seat)
        break
      }
    }
  })

  const attributedIdx = new Set()
  const rangeBySeat = new Map()
  let firstUnattributed = 0

  for (const stage of writingStages) {
    const post = stage.post
    if (!post) {
      rangeBySeat.set(stage.seat, { commits: [], indices: [] })
      continue
    }
    const postIdx = itemCommits.findIndex((c) => c.sha === post)
    if (postIdx === -1) {
      rangeBySeat.set(stage.seat, { commits: [], indices: [] })
      continue
    }

    let startIdx
    if (stage.pre) {
      const preIdx = itemCommits.findIndex((c) => c.sha === stage.pre)
      startIdx = preIdx !== -1 ? preIdx + 1 : firstUnattributed
    } else {
      startIdx = firstUnattributed
    }

    const idxSet = new Set()
    for (let i = 0; i < itemCommits.length; i++) {
      if (trailerSeatByIdx.get(i) === stage.seat) idxSet.add(i)
    }
    for (let i = startIdx; i <= postIdx; i++) {
      if (attributedIdx.has(i)) continue
      const trailerSeat = trailerSeatByIdx.get(i)
      if (trailerSeat !== undefined && trailerSeat !== stage.seat) continue
      idxSet.add(i)
    }

    const indices = Array.from(idxSet).sort((a, b) => a - b)
    for (const i of indices) attributedIdx.add(i)
    if (postIdx + 1 > firstUnattributed) firstUnattributed = postIdx + 1

    rangeBySeat.set(stage.seat, { commits: indices.map((i) => itemCommits[i]), indices })
  }

  return rangeBySeat
}

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'ico', 'jar', 'zip', 'gz', 'pdf', 'woff', 'woff2', 'ttf', 'class', 'db', 'sqlite',
])

// Double-encoded (mojibake) markers, written as \u escapes so this source stays ASCII.
const DOUBLE_ENCODED_PATTERNS = [
  /\u00C3\u00A2\u00E2\u201A\u00AC/, // triple encoding
  /\u00E2\u20AC/, // UTF-8 punctuation read as cp1252 (em dash, quotes, ellipsis)
  /\u00C2[\u0080-\u00BF]/, // UTF-8 Latin-1 supplement read as cp1252 (nbsp, section sign)
]

/**
 * scanTextEncoding(path, bytes) -> [{line, kind}]. kind is 'non-utf8' (a line that is not valid
 * UTF-8) or 'double-encoded' (a valid line carrying mojibake markers); lines are 1-based, at most
 * one entry per line (the first kind wins). A binary file (extension in BINARY_EXTENSIONS,
 * case-insensitive, or a NUL byte in the first 8000 bytes) and null or empty bytes are skipped.
 */
export function scanTextEncoding(path, bytes) {
  if (!bytes || bytes.length === 0) return []
  const ext = /\.([^./\\]+)$/.exec(String(path || ''))
  if (ext && BINARY_EXTENSIONS.has(ext[1].toLowerCase())) return []
  const head = bytes.length > 8000 ? bytes.subarray(0, 8000) : bytes
  if (head.indexOf(0) !== -1) return []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const hits = []
  const scanLine = (text, line) => {
    if (DOUBLE_ENCODED_PATTERNS.some((re) => re.test(text))) hits.push({ line, kind: 'double-encoded' })
  }
  let whole = null
  try {
    whole = decoder.decode(bytes)
  } catch {
    whole = null
  }
  if (whole !== null) {
    whole.split('\n').forEach((text, i) => scanLine(text, i + 1))
    return hits
  }
  let start = 0
  let line = 1
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0x0a) continue
    const chunk = bytes.subarray(start, i)
    let text = null
    try {
      text = decoder.decode(chunk)
    } catch {
      text = null
    }
    if (text === null) hits.push({ line, kind: 'non-utf8' })
    else scanLine(text, line)
    start = i + 1
    line++
  }
  return hits
}

/** Groups the run's commits by the `[short]` tag in their subject; an untagged commit is a warning. */
function groupCommitsByShort(gitFacts, warnings) {
  const commitsByShort = new Map()
  for (const c of (gitFacts && gitFacts.commits) || []) {
    const short = subjectTag(c.subject)
    if (!short) {
      warnings.push(`untagged commit ${c.sha.slice(0, 7)}`)
      continue
    }
    if (!commitsByShort.has(short)) commitsByShort.set(short, [])
    commitsByShort.get(short).push(c)
  }
  return commitsByShort
}

/** The roots an item's paths are relativized against: the worktree's git roots, else the worktree itself. */
function rootsFor(gitFacts, argItem) {
  const r = gitFacts && gitFacts.roots && gitFacts.roots[argItem.worktree]
  return Array.isArray(r) && r.length > 0 ? r : [argItem.worktree]
}

/** The planner output of an item and the file sets it declares. */
function declaredBy(argItem, resultByItemId, priorResult) {
  const resItem = resultByItemId.get(argItem.id) || { stages: [], outputs: {} }
  const out = plannerOutputFor(resItem, argItem, priorResult)
  return {
    plannerOut: out,
    main: (out && out.mainFiles) || [],
    docs: (out && out.docFiles) || [],
    tests: (out && out.testFiles) || [],
    edits: ((out && out.existingTestEdits) || []).map((e) => e.file),
  }
}

/**
 * Cross-item declarations: exact (non-glob) paths by every item with planner output (precedence), and each
 * item's full declared set for pattern-vs-pattern (directory/glob) coverage (D6).
 */
function collectDeclarations(doc, gitFacts, resultByItemId, priorResult) {
  const exactDeclarers = new Map() // normalized path -> [{id, short}]
  const patternOwners = [] // [{id, short, owner}]
  for (const other of doc.args.items) {
    const d = declaredBy(other, resultByItemId, priorResult)
    if (!d.plannerOut) continue
    const roots = rootsFor(gitFacts, other)
    patternOwners.push({ id: other.id, short: other.short, owner: makeOwner([...d.main, ...d.docs, ...d.tests, ...d.edits], roots) })
    for (const raw of [...d.main, ...d.docs, ...d.tests, ...d.edits]) {
      const e = relativizePath(raw, roots)
      if (!e || isGlob(e)) continue
      if (!exactDeclarers.has(e)) exactDeclarers.set(e, [])
      exactDeclarers.get(e).push({ id: other.id, short: other.short })
    }
  }
  return { exactDeclarers, patternOwners }
}

/**
 * Missing-sha check first (independent of attribution) over every declared stage. Symbolic refs are replaced
 * by their resolved SHA (gitFacts.resolved) and recorded in resolvedRefs. Returns the writing stages with
 * their resolved pre/post.
 */
function checkStageRefs(ctx, gitFacts) {
  const { argItem, resItem, itemCommits, findings, resolvedRefs } = ctx
  const resolvedMap = (gitFacts && gitFacts.resolved && gitFacts.resolved[argItem.worktree]) || {}
  const writingStages = []
  for (const stage of argItem.stages) {
    const stageRes = (resItem.stages || []).find((s) => s.seat === stage.seat)
    if (!stageRes) continue
    const commits = stageRes.commits || {}
    const resolvedStage = {}
    for (const field of ['pre', 'post']) {
      const ref = commits[field]
      if (!ref) {
        resolvedStage[field] = ref
        continue
      }
      if (HEX_SHA_RE.test(ref)) {
        resolvedStage[field] = ref
        if (!gitFacts.exists || gitFacts.exists[ref] !== true) findings.push(`missing sha ${ref}`)
        continue
      }
      const sha = typeof resolvedMap[ref] === 'string' ? resolvedMap[ref] : null
      if (!sha) {
        findings.push(`unresolved ref ${ref} (${stage.seat} ${field})`)
        resolvedStage[field] = undefined
        continue
      }
      resolvedStage[field] = sha
      resolvedRefs.push({ seat: stage.seat, field, ref, sha })
      if (field === 'post' && stage.writes && !itemCommits.some((c) => c.sha === sha)) {
        findings.push(`ref ${ref} resolved to ${sha.slice(0, 7)}, not a commit of this item`)
      }
    }
    if (stage.writes) writingStages.push({ seat: stage.seat, output: stage.output, pre: resolvedStage.pre, post: resolvedStage.post })
  }
  return writingStages
}

/** Seat trailers and file ownership of every commit attributed to a writing stage. */
function checkCommitOwnership(ctx, decls, writingStages, rangeByStageSeat) {
  const { argItem, declared, roots, findings, ownershipUnchecked } = ctx
  // D5: with no independent-author-v1 stage on this item, the implementer's owned set widens to
  // include the planner's testFiles/existingTestEdits - those tests are "unowned" by anyone
  // else, so the implementer writing them is not a foreign-file finding.
  const hasIndependentAuthorStage = argItem.stages.some((s) => s.output === 'independent-author-v1')
  const implOwner = makeOwner(
    [...declared.main, ...declared.docs, ...(hasIndependentAuthorStage ? [] : [...declared.tests, ...declared.edits])],
    roots
  )
  const authorOwner = makeOwner([...declared.tests, ...declared.edits], roots)
  const foreignOwner = (f, ownExactOwner) => {
    if (ownExactOwner.ownsExact(f)) return null
    const hit = (decls.exactDeclarers.get(f) || []).find((o) => o.id !== argItem.id)
    return hit ? hit.short : null
  }
  // D6: the writer covers f only through a directory or glob, and another item's directory or
  // glob covers it too (two items' exact declarations of one file are serialized by locks instead).
  const patternCoOwner = (f, owner) => {
    if (owner.ownsExact(f) || !owner.owns(f)) return null
    const hit = decls.patternOwners.find((o) => o.id !== argItem.id && !o.owner.ownsExact(f) && o.owner.owns(f))
    return hit ? hit.short : null
  }
  for (const stage of writingStages) {
    const range = rangeByStageSeat.get(stage.seat)
    for (const commit of range.commits) {
      if (!hasSeatLine(commit.body, stage.seat)) {
        findings.push(`missing Seat trailer ${commit.sha.slice(0, 7)}`)
      }
      const files = (commit.files || []).map((f) => relativizePath(f, roots))
      const who = stage.seat
      const owner = stage.output === 'implementer-v1' ? implOwner
        : stage.output === 'independent-author-v1' ? authorOwner : null
      if (!owner) continue
      for (const f of files) {
        const foreign = foreignOwner(f, owner)
        if (foreign) findings.push(`${who} wrote ${f} owned by item ${foreign}`)
        else if (!owner.owns(f)) {
          if (!ownershipUnchecked) findings.push(`${who} wrote unowned ${f}`)
        }
        else {
          const co = patternCoOwner(f, owner)
          if (co) findings.push(`${who} wrote ${f} also covered by item ${co}`)
        }
      }
    }
  }
}

/**
 * Fix-cycle boundary and commit order. The boundary is the earliest reseat ledger `pre` position in the
 * run's log: order is judged only over item commits at or before it (pre == baseSha -> before every commit).
 * Then every ordered pair of writing stages (earlier, later) in plan order: the later seat's first commit
 * must come after the earlier seat's last (a seat that runs after another commits after it).
 */
function checkCommitOrder(ctx, doc, gitFacts, rangeByStageSeat) {
  const { argItem, resItem, itemCommits, findings } = ctx
  let boundary = Infinity
  const fullLog = (gitFacts && gitFacts.commits) || []
  for (const r of resItem.reseats || []) {
    let pos
    if (r.pre && r.pre === doc.args.baseSha) pos = -1
    else {
      const idx = r.pre ? fullLog.findIndex((c) => c.sha === r.pre) : -1
      pos = idx === -1 ? undefined : idx
    }
    if (pos === undefined) findings.push(`reseat ${r.seat} pre ${String(r.pre || '').slice(0, 7)} not in run history`)
    else if (pos < boundary) boundary = pos
  }
  const inBoundary = (c) => boundary === Infinity || fullLog.findIndex((x) => x.sha === c.sha) <= boundary

  const orderedWriters = argItem.stages.filter((s) => s.writes && rangeByStageSeat.get(s.seat))
  for (let a = 0; a < orderedWriters.length; a++) {
    for (let b = a + 1; b < orderedWriters.length; b++) {
      const earlier = orderedWriters[a]
      const later = orderedWriters[b]
      const earlierIdx = rangeByStageSeat.get(earlier.seat).indices.filter((i) => inBoundary(itemCommits[i]))
      const laterIdx = rangeByStageSeat.get(later.seat).indices.filter((i) => inBoundary(itemCommits[i]))
      if (earlierIdx.length > 0 && laterIdx.length > 0 && laterIdx[0] <= earlierIdx[earlierIdx.length - 1]) {
        findings.push(`${later.seat} commit ${itemCommits[laterIdx[0]].sha.slice(0, 7)} precedes ${earlier.seat}`)
      }
    }
  }
}

/**
 * The orchestrator-seat verify commands for an item. An entry with appliesTo is kept only when a file of
 * this item's tagged commits matches it.
 */
function orchestratorVerifyCommands(ctx, project) {
  const { itemCommits, roots } = ctx
  const changedFiles = [...new Set(itemCommits.flatMap((c) => c.files || []).map((f) => relativizePath(f, roots)).filter(Boolean))]
  return (project.verify || [])
    .filter((v) => Array.isArray(v.seats) && v.seats.includes('orchestrator'))
    .filter((v) => !Array.isArray(v.appliesTo) || v.appliesTo.length === 0 || changedFiles.some((f) => appliesToMatch(f, v.appliesTo)))
    .map((v) => (Array.isArray(v.appliesTo) ? { name: v.name, command: v.command, appliesTo: v.appliesTo } : { name: v.name, command: v.command }))
}

/** One finding per text-encoding hit over the files of the item's tagged commits (absent blobs: no check). */
function checkTextEncoding(ctx, gitFacts) {
  const { argItem, itemCommits, roots, findings } = ctx
  const blobs = gitFacts && gitFacts.blobs && gitFacts.blobs[argItem.worktree]
  if (!blobs) return
  const seenFiles = new Set()
  for (const c of itemCommits) {
    for (const f of c.files || []) {
      if (seenFiles.has(f)) continue
      seenFiles.add(f)
      for (const hit of scanTextEncoding(f, blobs[f])) {
        findings.push(`${relativizePath(f, roots)}:${hit.line} non-UTF-8 or double-encoded text`)
      }
    }
  }
}

/** Planner sweep disposal and docs-sweep ownership; only on an item with planner output. */
function checkPlannerSweep(ctx, warnings) {
  const { argItem, plannerOut, findings } = ctx
  if (!Array.isArray(plannerOut.sweep)) {
    warnings.push(`${argItem.short} planner sweep not reported`)
    return
  }
  for (const entry of plannerOut.sweep) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.disposed < entry.hits) {
      const grep = String(entry.grep ?? '').slice(0, 60)
      findings.push(`planner sweep ${entry.kind} "${grep}" disposed ${entry.disposed} of ${entry.hits}`)
    }
    for (const file of Array.isArray(entry.unowned) ? entry.unowned : []) {
      if (typeof file === 'string') warnings.push(`${argItem.short} docs sweep unowned ${file}`)
    }
  }
}

/** Each plan scenario id absent from the independent author's manifest; only on an item with planner output. */
function checkScenarioCoverage(ctx) {
  const { argItem, resItem, plannerOut, findings } = ctx
  const planIds = plannerOut.testPlanScenarios
  const authorOut = outputForStageId(resItem, argItem, 'independent-author-v1')
  const manifestIds = authorOut ? authorOut.manifestScenarios : undefined
  if (!Array.isArray(planIds) || !Array.isArray(manifestIds)) return
  const inManifest = new Set(manifestIds)
  const reported = new Set()
  for (const id of planIds) {
    if (inManifest.has(id) || reported.has(id)) continue
    reported.add(id)
    findings.push(`test-manifest misses plan scenario ${id}`)
  }
}

/**
 * An item whose run did not finish (a stopped or deferred stage) is not advanced: post-run Step 4 leaves out
 * every item that fails Step 1, and notes-audit skips unfinished stages by design (S12), so the finding is here.
 */
function checkItemFinished(ctx, resultByItemId) {
  const { argItem, resItem, findings } = ctx
  if (resultByItemId.has(argItem.id) && resItem.status && resItem.status !== 'done') {
    findings.push(`item ${resItem.status}: ${resItem.reason || 'no reason given'}`)
  }
}

/** Runs every check against one plan item and returns its verdict entry. */
function verifyItem(argItem, doc, resultByItemId, gitFacts, priorResult, commitsByShort, decls, project, warnings) {
  const resItem = resultByItemId.get(argItem.id) || { stages: [], outputs: {} }
  const declared = declaredBy(argItem, resultByItemId, priorResult)
  const plannerOut = declared.plannerOut
  const ctx = {
    argItem,
    resItem,
    itemCommits: commitsByShort.get(argItem.short) || [],
    roots: rootsFor(gitFacts, argItem),
    declared,
    plannerOut,
    findings: [],
    resolvedRefs: [],
    // No planner seat in the type means no declaration to hold a write against; a stage merely absent from this
    // plan (a resumed or retried item) still fails closed.
    ownershipUnchecked: !plannerOut && argItem.noPlannerSeat === true,
  }
  if (ctx.ownershipUnchecked && ctx.itemCommits.length > 0) warnings.push(`${argItem.short} no planner seat: file ownership not checked`)

  const writingStages = checkStageRefs(ctx, gitFacts)
  const rangeByStageSeat = attributeCommits(ctx.itemCommits, writingStages)
  checkCommitOwnership(ctx, decls, writingStages, rangeByStageSeat)
  checkCommitOrder(ctx, doc, gitFacts, rangeByStageSeat)
  const verifyCommands = orchestratorVerifyCommands(ctx, project)
  checkTextEncoding(ctx, gitFacts)
  if (plannerOut) {
    checkPlannerSweep(ctx, warnings)
    checkScenarioCoverage(ctx)
  }
  checkItemFinished(ctx, resultByItemId)

  const status = plannerOut || ctx.ownershipUnchecked ? resItem.status || 'unknown' : 'skipped: no planner output'
  return {
    id: argItem.id,
    short: argItem.short,
    status,
    ok: ctx.findings.length === 0,
    findings: ctx.findings,
    resolvedRefs: ctx.resolvedRefs,
    redProof: redProofBudget((plannerOut && plannerOut.redProofShape) || null, verifyCommands, project),
  }
}

/**
 * verify(doc, result, gitFacts) -> {ok, items:[{id, short, status, ok, findings, redProof}], warnings}.
 * gitFacts = {exists:{[sha]:bool}, commits:[{sha, subject, body, files[]}], roots?:{[worktree]:string[]},
 * resolved?:{[worktree]:{[ref]:sha|null}}} oldest-first (roots/resolved are optional git facts). A
 * commit belongs to an item by the '[<short>]' tag in its subject; untagged -> a run-level
 * warning. Findings: missing sha, missing Seat trailer, unowned files written by the
 * implementer/test-author, a file the writer covers only by directory/glob that another item's
 * directory/glob also covers ('<who> wrote <f> also covered by item <short>'), test-author
 * committing before the implementer's last commit, a 'reseat <seat> pre <sha7> not in run history'
 * finding for a reseat ledger `pre` that is not in the run's item history. Fix-cycle boundary: the
 * test-author-before-implementer order is judged only over item commits at or before the earliest
 * reseat ledger `pre` (the ledger `pre` is trusted as recorded). Optional gitFacts.blobs =
 * {[worktree]:{[path]:Uint8Array|null}} (keyed by the commit file path as git printed it) adds one
 * '<file>:<line> non-UTF-8 or double-encoded text' finding per scanTextEncoding hit over the files
 * of the item's tagged commits (a null blob is skipped; absent blobs means no check).
 * A commit carries its Seat trailer when hasSeatLine(body, seat) holds (an exact line, see there).
 * On an item with planner-v1 output: a planner `sweep` entry with disposed < hits is the finding
 * 'planner sweep <kind> "<grep cut to 60 characters>" disposed <d> of <h>'; a sweep that is not an
 * array is the warning '<short> planner sweep not reported' (`[]` is reported); each `unowned`
 * file of an entry is the warning '<short> docs sweep unowned <file>'. When the planner's
 * testPlanScenarios and the independent-author-v1 output's manifestScenarios are both arrays, each
 * distinct plan id absent from the manifest (exact compare, plan order) is the finding
 * 'test-manifest misses plan scenario <id>'; manifest ids absent from the plan are ignored.
 * Optional priorResult (a raw earlier result-v1 or state-v1) supplies the planner output of an item
 * whose plan has no planner-v1 stage, see plannerOutputFor.
 * An item the plan marks noPlannerSeat (its type declares no planner seat) and with no planner output has no
 * declared files: no write is reported unowned, and the warning
 * '<short> no planner seat: file ownership not checked' says so. A write to a file another item declares exactly
 * is still a finding.
 * Each item's `redProof` is the budget redProofBudget builds. Its commands are the project's
 * `orchestrator`-seat verify entries, less each entry whose appliesTo matches no file of the item's
 * tagged commits (relativized; an entry without appliesTo is always kept).
 */
export function verify(doc, result, gitFacts, priorResult) {
  const project = (doc.args && doc.args.project) || {}
  const warnings = []
  const commitsByShort = groupCommitsByShort(gitFacts, warnings)
  const resultByItemId = new Map((result.items || []).map((r) => [r.id, r]))
  const decls = collectDeclarations(doc, gitFacts, resultByItemId, priorResult)
  const items = doc.args.items.map((argItem) =>
    verifyItem(argItem, doc, resultByItemId, gitFacts, priorResult, commitsByShort, decls, project, warnings))
  return { ok: items.every((it) => it.ok), items, warnings, knownRed: Array.isArray(project.knownRed) ? project.knownRed : [] }
}

// ---------------------------------------------------------------------------------------
// Red proofs and the notes audit
// ---------------------------------------------------------------------------------------

/**
 * redProofBudget(shape, commands, project) -> {shape, commands, orchestratorTurn}. The planner's shape is
 * kept verbatim. orchestratorTurn says whether the shape names work for the orchestrator: false for no
 * shape, and false when an entry of project.redProofShapesWithoutOrchestrator equals the trimmed shape or
 * is followed in it by a colon (`<entry>:<anything>`); true otherwise. The commands are not judged here:
 * a non-empty list is orchestrator work whatever the shape says.
 */
export function redProofBudget(shape, commands, project) {
  const listed = Array.isArray(project && project.redProofShapesWithoutOrchestrator) ? project.redProofShapesWithoutOrchestrator : []
  const s = typeof shape === 'string' ? shape.trim() : ''
  const noTurn = listed.some((e) => typeof e === 'string' && e.trim() !== '' && (s === e.trim() || s.startsWith(`${e.trim()}:`)))
  return { shape: shape || null, commands, orchestratorTurn: s !== '' && !noTurn }
}

/** redProofHasWork(redProof) -> true when a red-proof decide has something for the orchestrator to run. */
export function redProofHasWork(redProof) {
  if (!redProof) return false
  if (Array.isArray(redProof.commands) && redProof.commands.length > 0) return true
  // A verify answer saved before orchestratorTurn existed carries no flag: its shape still counts.
  return !!redProof.shape && redProof.orchestratorTurn !== false
}

/**
 * expectedNotes(doc) -> [{itemId, key, seat, optional?}] in args/stage/note order. Inserted stages
 * own no notes; orchestratorNotes are not stage-owned, so they never appear here.
 */
export function expectedNotes(doc) {
  const out = []
  for (const item of doc.args.items) {
    for (const stage of item.stages) {
      const optional = new Set(stage.optionalNotes || [])
      for (const key of stage.notes || []) {
        const row = { itemId: item.id, key, seat: stage.seat }
        if (optional.has(key)) row.optional = true
        out.push(row)
      }
    }
  }
  return out
}

/**
 * notesAudit(doc, observed, itemIds?, opts?) -> {ok, items:[{itemId, short, ok, missing, skipped?}]}.
 * observed = [{itemId, key}] (the orchestrator lists each item's notes with notes_read list keys:[...]).
 * A required stage-owned note with no observed row is `missing`; an optional one never is. Who wrote a
 * note is not audited: the server enforces each seat's lane (note_owned_by_other, seat_forbidden).
 * With opts.result (the run's result document), only stages whose result status is `done` are
 * expected; an item with no result entry, or no done stage that owns a note, reports
 * {ok:true, missing:[], skipped:true}.
 */
export function notesAudit(doc, observed, itemIds, opts) {
  const filter = itemIds ? new Set(itemIds) : null
  const resultByItemId = opts && opts.result ? new Map((opts.result.items || []).map((r) => [r.id, r])) : null
  const items = doc.args.items
    .filter((item) => !filter || filter.has(item.id) || filter.has(item.short))
    .map((item) => {
      let stages = item.stages
      if (resultByItemId) {
        const resItem = resultByItemId.get(item.id)
        const doneSeats = new Set(((resItem && resItem.stages) || []).filter((s) => s.status === 'done').map((s) => s.seat))
        stages = resItem ? item.stages.filter((s) => doneSeats.has(s.seat)) : []
        if (!stages.some((s) => (s.notes || []).length > 0)) {
          return { itemId: item.id, short: item.short, ok: true, missing: [], skipped: true }
        }
      }
      const have = new Set((observed || []).filter((o) => o && o.itemId === item.id).map((o) => o.key))
      const missing = []
      for (const stage of stages) {
        const optional = new Set(stage.optionalNotes || [])
        for (const key of stage.notes || []) {
          if (!optional.has(key) && !have.has(key) && !missing.includes(key)) missing.push(key)
        }
      }
      return { itemId: item.id, short: item.short, ok: missing.length === 0, missing }
    })
  return { ok: items.every((it) => it.ok), items }
}

// ---------------------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------------------

/**
 * metersOf(usage) -> {input, cacheWrite, cacheRead, output} from a dispatch-meta entry's usage, or
 * undefined when the entry has none. Pure helper of provenance().
 */
function metersOf(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const n = (v) => (Number.isFinite(v) ? v : 0)
  return { input: n(usage.input), cacheWrite: n(usage.cacheWrite), cacheRead: n(usage.cacheRead), output: n(usage.output) }
}

const nonCached = (m) => m.input + m.cacheWrite + m.output

/**
 * provenance({core, doc, result, method:'A'|'B', turns, meta?, journal?}) -> {[itemId]: line}.
 * seats = result stages in order; model per seat from meta['<seat>:<short>'].model, else the
 * stage's modelReported, else its dispatch.model, else 'unknown'. model = the entry seat's
 * model (else the first work-stage seat's). isolation = 'worktree:<item.worktree>'. agents =
 * stage count. Tokens come ONLY from the seats' transcript meters, meta['<seat>:<short>'].usage
 * ({input, cacheWrite, cacheRead, output}, written by dispatch-meta): seat-meters lists each seat's
 * four meters in seats= order ('<seat>:unknown' for a seat with no meters), meters is the item's
 * sum, and tokens = input + cacheWrite + output (non-cached) over the line's seats. tokens and
 * meters are 'unknown' as soon as one seat has no meters (a gap, never zero), and each such seat
 * adds a warning to the optional `warnings` array. duration is always 'unknown' (no per-seat
 * source). Neither the workflow notification figure nor 'see:<short>' is ever written. Optional
 * extraSeats=[{seat,model,tokens?,effort?,cause?}] plus item (short|id) restricts the output to that
 * item and appends the 'extra-seats=...' line 2. deferred = result.deferred.length +
 * args.deferred.length. in-run-edges = doc.meta.inRunEdges.length. orchestrator-turns = turns.
 * substituted lists seats whose meta model differs from stage.dispatch.model. model-source is
 * 'meta' only when every seat's model came from meta, else 'self-report'. efforts lists one
 * seat:effort per seat: the meta entry's effort (observed in the seat's transcript by
 * collectDispatchMeta) when present, else the stage dispatch effort (assigned); omitted when
 * neither exists. effort-source is 'transcript' when every listed effort came from meta,
 * 'assigned' when none did, else 'mixed'. effort-substituted lists seats whose observed effort
 * differs from the assigned one.
 * extra-seats rows (ledger first, then extraSeats; the flag's model wins, ledger effort and cause
 * stay) carry six fields seat:model:tokens:effort:cause:meters when meta['<seat>:<short>'].usage
 * exists. A row's tokens and meters come only from meta: a numeric tokens value from the ledger or
 * the flag is ignored with a warning, and a row with no meters reads tokens 'unknown' plus a gap
 * warning. On the item path the item's review-fail lines (reviewFailLines) follow the extra-seats line.
 */
export function provenance({ core, doc, result, method, turns, meta, journal, extraSeats, item: onlyItem, warnings }) {
  const out = {}
  if (extraSeats && extraSeats.length > 0 && !onlyItem) {
    throw new Error('provenance: extraSeats requires a single item (--item)')
  }
  const resultByItemId = new Map((result.items || []).map((r) => [r.id, r]))
  // On the --item path only the selected item warns about its unmetered seats.
  const warnItemId = onlyItem ? findItem(resolvePlan(core, doc).plan, onlyItem).id : undefined

  for (const item of doc.args.items) {
    const resItem = resultByItemId.get(item.id)
    const resultStages = (resItem && resItem.stages && resItem.stages.length > 0) ? resItem.stages : item.stages
    const seats = []
    const substituted = []
    const efforts = []
    const effortSubstituted = []
    let anyEffortMeta = false
    let anyEffortAssigned = false
    let anyFromMeta = false
    let anySelfReport = false
    const seatMeters = []
    const itemMeters = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
    let allMetered = true

    for (const s of resultStages) {
      const seat = s.seat
      const stageDef = item.stages.find((st) => st.seat === seat) || {}
      const metaEntry = meta && meta[`${seat}:${item.short}`]
      let model
      if (metaEntry && metaEntry.model) {
        model = metaEntry.model
        anyFromMeta = true
      } else if (s.modelReported) {
        model = s.modelReported
        anySelfReport = true
      } else {
        model = (stageDef.dispatch && stageDef.dispatch.model) || 'unknown'
        anySelfReport = true
      }
      seats.push({ seat, model })
      const seatUsage = metersOf(metaEntry && metaEntry.usage)
      seatMeters.push({ seat, meters: seatUsage || 'unknown' })
      if (seatUsage) {
        for (const key of Object.keys(itemMeters)) itemMeters[key] += seatUsage[key]
      } else {
        allMetered = false
        if (Array.isArray(warnings) && (warnItemId === undefined || warnItemId === item.id)) warnings.push(`provenance: ${item.short} seat ${seat} has no transcript meters (a gap, not zero)`)
      }
      const assignedEffort = stageDef.dispatch && stageDef.dispatch.effort
      if (metaEntry && metaEntry.effort) {
        efforts.push({ seat, effort: metaEntry.effort })
        anyEffortMeta = true
        if (assignedEffort && assignedEffort !== metaEntry.effort) effortSubstituted.push({ seat, requested: assignedEffort })
      } else if (assignedEffort) {
        efforts.push({ seat, effort: assignedEffort })
        anyEffortAssigned = true
      }
      const requested = stageDef.dispatch && stageDef.dispatch.model
      if (requested && model !== requested) substituted.push({ seat, requested })
    }

    const enterStage = item.stages.find((s) => s.enters)
    const firstWorkStage = item.stages.find((s) => s.phase === 'work')
    const entrySeatOut = enterStage && seats.find((s) => s.seat === enterStage.seat)
    const firstWorkOut = firstWorkStage && seats.find((s) => s.seat === firstWorkStage.seat)
    const modelField = (entrySeatOut && entrySeatOut.model) || (firstWorkOut && firstWorkOut.model) || 'unknown'

    const tokens = seats.length > 0 && allMetered ? nonCached(itemMeters) : 'unknown'

    const deferredCount = ((result.deferred && result.deferred.length) || 0) + ((doc.args.deferred && doc.args.deferred.length) || 0)
    const inRunEdges = (doc.meta && Array.isArray(doc.meta.inRunEdges)) ? doc.meta.inRunEdges.length : 0

    const fields = {
      adapter: method === 'A' ? 'claude-workflow' : 'claude-agent',
      run: doc.args.runId,
      seats,
      model: modelField,
      isolation: `worktree:${item.worktree}`,
      agents: resultStages.length,
      tokens,
      duration: 'unknown',
      deferred: deferredCount,
      inRunEdges,
      orchestratorTurns: turns,
    }
    if (substituted.length > 0) fields.substituted = substituted
    fields.modelSource = anyFromMeta && !anySelfReport ? 'meta' : 'self-report'
    if (journal) fields.journal = journal
    if (efforts.length > 0) {
      fields.efforts = efforts
      fields.effortSource = anyEffortMeta && !anyEffortAssigned ? 'transcript' : (anyEffortMeta ? 'mixed' : 'assigned')
    }
    if (effortSubstituted.length > 0) fields.effortSubstituted = effortSubstituted
    if (seats.length > 0) {
      fields.meters = allMetered ? itemMeters : 'unknown'
      fields.seatMeters = seatMeters
    }
    if (doc.args.serverRunId) fields.extra = { 'server-run': doc.args.serverRunId }

    out[item.id] = formatProvenance(fields)
  }

  if (onlyItem) {
    const { plan } = resolvePlan(core, doc)
    const target = findItem(plan, onlyItem)
    const line = out[target.id]
    const resTarget = resultByItemId.get(target.id)
    const merged = ((resTarget && resTarget.reseats) || []).map((r) => {
      const row = { seat: r.seat, model: r.model, tokens: r.tokens }
      if (r.effort) row.effort = r.effort
      if (r.cause) row.cause = r.cause
      return row
    })
    for (const e of extraSeats || []) {
      const at = merged.findIndex((r) => r.seat === e.seat)
      if (at === -1) merged.push(e)
      else {
        // The flag's model wins; effort and cause the flag row lacks stay from the ledger.
        const prev = merged[at]
        const row = Object.assign({}, e)
        if (!row.effort && prev.effort) row.effort = prev.effort
        if (!row.cause && prev.cause) row.cause = prev.cause
        merged[at] = row
      }
    }
    // Tokens and meters come only from the seat transcript; a ledger or flag figure is ignored.
    for (const row of merged) {
      const given = row.tokens
      if (given !== undefined && given !== null && given !== 'unknown' && Array.isArray(warnings)) {
        warnings.push(`provenance: ${target.short} seat ${row.seat} tokens ${given} ignored; transcript meters are the only source`)
      }
      const entry = meta && meta[`${row.seat}:${target.short}`]
      const m = metersOf(entry && entry.usage)
      if (m) {
        row.tokens = nonCached(m)
        row.meters = m
      } else {
        row.tokens = 'unknown'
        delete row.meters
        if (Array.isArray(warnings)) warnings.push(`provenance: ${target.short} seat ${row.seat} has no transcript meters (a gap, not zero)`)
      }
    }
    const extraLine = formatExtraSeats(merged)
    const lines = [line, ...(extraLine ? [extraLine] : []), ...reviewFailLines(resTarget, doc.args.runId)]
    return { [target.id]: lines.join('\n') }
  }

  return out
}

/**
 * reviewFailLines(resItem, runId) -> one 'review-fail=A<n>' line per record of resItem.reviewFails ({cycle, cls, reason,
 * ruledBy}, written by the run helper when a review fails), in cycle order. A record's fix seats are the reseat ledger
 * rows of its cycle with cause review (record 0025: the class, its reason, who ruled and the fix seats dispatched).
 */
export function reviewFailLines(resItem, runId) {
  const fails = (resItem && Array.isArray(resItem.reviewFails) ? resItem.reviewFails : [])
    .filter((f) => f && Number.isInteger(f.cycle))
    .slice()
    .sort((a, b) => a.cycle - b.cycle)
  const ledger = resItem && Array.isArray(resItem.reseats) ? resItem.reseats : []
  return fails.map((f) => formatReviewFail({
    cycle: f.cycle,
    cls: f.cls,
    ruledBy: f.ruledBy,
    fixSeats: ledger.filter((r) => r && r.cycle === f.cycle && r.cause === 'review').map((r) => r.seat),
    run: runId,
    reason: f.reason,
  }))
}

// ---------------------------------------------------------------------------------------
// The owned-file diff
// ---------------------------------------------------------------------------------------

/**
 * The owned-file pathspec of an item's diff, shared by the reviewer prompt and the observation-fix judgement
 * so the two never disagree on which files are the item's. Returns {pathspec, unrooted}: pathspec is ''
 * (whole tree, or nothing owned) or ' -- ' plus the quoted specs; unrooted lists the non-empty entries left
 * out of it.
 * D5: every owned path (main + docs + tests + existing-test edits), relativized against the
 * worktree and repo root, deduped in order, with explicit pathspec magic so a literal path
 * never globs and a glob never matches across '/'. Unrooted entries are named, not passed.
 */
export function ownedDiffSpec(plan, item, plannerOut) {
  const owned = [].concat(
    plannerOut.mainFiles || [], plannerOut.docFiles || [], plannerOut.testFiles || [],
    ((plannerOut.existingTestEdits || []).filter((e) => e && e.file).map((e) => e.file))
  )
  const roots = itemRootsOf(plan, item)
  const specs = []
  const seen = new Set()
  // An owned entry that relativizes to '' ('.', './', the worktree or repo root itself) owns the
  // whole tree, so the diff gets no pathspec at all rather than a narrowed one.
  const unrooted = []
  let wholeTree = false
  for (const raw of owned) {
    const rel = relativizePath(raw, roots)
    if (isUnrooted(rel)) {
      if (!rel) wholeTree = true
      else if (!unrooted.includes(rel)) unrooted.push(rel)
      continue
    }
    if (seen.has(rel)) continue
    seen.add(rel)
    specs.push(shellQuote(`${isGlob(rel) ? ':(glob)' : ':(literal)'}${rel}`))
  }
  return { pathspec: !wholeTree && specs.length > 0 ? ` -- ${specs.join(' ')}` : '', unrooted }
}

/**
 * The item's owned-file diff from base to HEAD, the one lookup the reviewer prompt and the observation-fix
 * judgement share. Returns {command, unrooted, known}: known is false when no planner output is known for the
 * item (no result entry and no prior result), and command is then the bare diff; unrooted lists the owned
 * entries the pathspec cannot carry.
 */
export function ownedDiffFor(plan, item, result, priorResult, base) {
  const resItem = result ? (result.items || []).find((r) => r.id === item.id) : undefined
  const plannerOut = resItem || priorResult ? plannerOutputFor(resItem || { stages: [], outputs: {} }, item, priorResult) : null
  const { pathspec, unrooted } = plannerOut ? ownedDiffSpec(plan, item, plannerOut) : { pathspec: '', unrooted: [] }
  return { command: `git -C ${item.worktree} diff ${base}..HEAD${pathspec}`, unrooted, known: Boolean(plannerOut) }
}

/**
 * The diff command of an item's fix, <base>..HEAD restricted to its owned files (the reviewer prompt's pathspec);
 * a bare diff when the planner output is unknown. Owned entries the pathspec cannot carry are named in a trailing
 * shell comment, ' # UNROOTED (not in pathspec): ...', so running the command as given still works. An unrooted
 * entry holding a control character (a newline would end the comment) throws 'invalid args: ...', the character
 * written as \xNN.
 */
export function ownedDiffCommand(core, doc, idOrShort, result, priorResult, base) {
  const { plan } = resolvePlan(core, doc)
  const { command, unrooted } = ownedDiffFor(plan, findItem(plan, idOrShort), result, priorResult, base)
  const unsafe = unrooted.find((e) => /[\x00-\x1f\x7f]/.test(e))
  if (unsafe !== undefined) {
    const shown = unsafe.replace(/[\x00-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)
    throw new Error(`invalid args: the unrooted owned entry "${shown}" holds a control character; the diff command cannot name it`)
  }
  return unrooted.length > 0 ? `${command} # UNROOTED (not in pathspec): ${unrooted.join(' ')}` : command
}

// ---------------------------------------------------------------------------------------
// Git facts: what verify reads, gathered through the injected io
// ---------------------------------------------------------------------------------------

/**
 * gatherGitFacts(doc, result, io) -> the gitFacts verify() takes: {exists, commits, resolved, roots, blobs?}.
 * Calls only io.git and, when the io has one, io.gitBytes (blobs are gathered only then). Shared by the
 * verify command and the run helper's step command.
 */
export function gatherGitFacts(doc, result, io) {
  const worktrees = Array.from(new Set(doc.args.items.map((it) => it.worktree)))
  const exists = {}
  const resolved = {}
  const roots = {}
  const commits = []
  for (const wt of worktrees) {
    // Roots to strip from declared/changed paths: the worktree top-level and the main checkout
    // (parent of the git common dir).
    const rootList = []
    const top = io.git(wt, ['rev-parse', '--show-toplevel'])
    if (top && top.status === 0 && String(top.stdout || '').trim()) rootList.push(String(top.stdout).trim())
    const common = io.git(wt, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    if (common && common.status === 0 && String(common.stdout || '').trim()) {
      const c = normalizePath(String(common.stdout).trim()).replace(/\/+$/, '')
      const parent = c.replace(/\/\.git$/, '')
      if (parent !== c && parent) rootList.push(parent)
    }
    roots[wt] = rootList
    resolved[wt] = {}
    for (const item of doc.args.items) {
      if (item.worktree !== wt) continue
      for (const stage of item.stages) {
        const resItem = (result.items || []).find((r) => r.id === item.id)
        const stageRes = resItem && (resItem.stages || []).find((s) => s.seat === stage.seat)
        for (const ref of [stageRes && stageRes.commits && stageRes.commits.pre, stageRes && stageRes.commits && stageRes.commits.post]) {
          if (!ref) continue
          if (HEX_SHA_RE.test(ref)) {
            if (!(ref in exists)) {
              const r = io.git(wt, ['cat-file', '-e', ref])
              exists[ref] = r.status === 0
            }
          } else if (!(ref in resolved[wt])) {
            // Symbolic ref (HEAD, branch, tag...): resolve in the item's worktree; never cat-file it.
            let sha = null
            if (!ref.startsWith('-')) {
              const r = io.git(wt, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
              const out = r && r.status === 0 ? String(r.stdout || '').trim() : ''
              sha = /^[0-9a-f]{40,64}$/.test(out) ? out : null
            }
            resolved[wt][ref] = sha
          }
        }
      }
    }
    // core.quotepath=false: a non-ASCII path prints as its UTF-8 bytes, not C-quoted, so it matches the declared path.
    const log = io.git(wt, ['-c', 'core.quotepath=false', 'log', '--reverse', '--topo-order', '--format=%H%x1f%s%x1f%b%x1e', '--name-only', `${doc.args.baseSha}..HEAD`])
    commits.push(...parseGitLog(log.stdout))
  }
  const gitFacts = { exists, commits, resolved, roots }
  if (typeof io.gitBytes === 'function') {
    // Bytes of every tagged commit's files at the worktree HEAD; a non-zero status (deleted,
    // renamed away, quoted path) or a spawn failure is a null blob (skipped).
    const blobs = {}
    for (const wt of worktrees) {
      const paths = new Set()
      for (const item of doc.args.items) {
        if (item.worktree !== wt) continue
        for (const c of commits) {
          if (subjectTag(c.subject) !== item.short) continue
          for (const f of c.files || []) paths.add(f)
        }
      }
      blobs[wt] = {}
      for (const f of paths) {
        const r = io.gitBytes(wt, ['cat-file', 'blob', `HEAD:${f}`])
        blobs[wt][f] = r && r.status === 0 && r.stdout ? r.stdout : null
      }
    }
    gitFacts.blobs = blobs
  }
  return gitFacts
}

// ---------------------------------------------------------------------------------------
// The --prior-result document check
// ---------------------------------------------------------------------------------------

/** priorResultProblem(prior, path) -> why a --prior-result document is refused, or null when it is a result-v1 or state-v1. */
export function priorResultProblem(prior, path) {
  if (typeof prior !== 'object' || prior === null || (prior.contract !== 'implement-wave/result-v1' && prior.contract !== STATE_CONTRACT)) {
    return `--prior-result ${path} is neither implement-wave/result-v1 nor run-wave/state-v1`
  }
  return null
}
