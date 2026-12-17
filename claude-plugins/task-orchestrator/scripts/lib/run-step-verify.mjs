// run-step-verify.mjs - post-run stages 1 to 3 of run-step.mjs: the verify, notes audit and closure-record
// stages. Each takes the step context `ctx`; none writes state.json (only run-step.mjs does).

import { findItem } from './run-kernel.mjs'
import { verify, notesAudit, provenance, gatherGitFacts, redProofHasWork } from './run-verify.mjs'
import { collectDispatchMeta, dispatchMetaLabels, layerMeters } from './session-meters.mjs'
import { invalid, callError, dataOf, firstError, PENDING, BAD, runTokenCall } from './run-step-ctx.mjs'
import { keyOf, schemaNote, declaredOwnership, stageOwns, parentMerge, upsertOrphanAware } from './run-step-common.mjs'
import { trackingBody } from './run-step-work-exit.mjs'

/** Steps 1 and 2 inputs: per item its schema, its seat-note list, and the notes step 4 reads. */
export function gatherItemReads(ctx) {
  let waiting = false
  for (const item of ctx.plan.items) {
    const s = item.short
    const keys = []
    for (const st of item.stages) for (const k of st.notes || []) if (!keys.includes(k)) keys.push(k)
    const calls = [
      [`${s}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: item.id } }],
      [`${s}/notes`, { tool: 'notes_read', args: { select: 'list', itemId: item.id, keys } }],
      [`${s}/${keyOf(item, 'closure-record')}`, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: keyOf(item, 'closure-record') } }],
    ]
    for (const key of ['task-scope', 'diagnosis', 'specification']) calls.push([`${s}/spec-${key}`, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key } }])
    const answers = []
    for (const [name, payload] of calls) {
      const ans = ctx.call(name, runTokenCall(ctx, payload))
      if (ans === PENDING) waiting = true
      else answers.push([name, ans])
    }
    if (answers.length < calls.length) continue
    // A failed read stops its item with the code; a note get answered not_found is a note never written.
    for (const [name, ans] of answers) {
      const e = callError(ans)
      const optional = !name.endsWith('/schema') && !name.endsWith('/notes')
      if (e && !(optional && e.code === 'not_found')) {
        ctx.stop(s, `read ${name.slice(s.length + 1)} ${e.code || 'failed'}`)
        break
      }
    }
  }
  return !waiting
}

const UNOWNED_RE = /^\S+ wrote unowned (\S.*)$/

/** A failed verify row whose findings are all `<seat> wrote unowned <file>`: judged, not stopped at once. */
const ownershipOnly = (row) => row.ok === false && Array.isArray(row.findings) && row.findings.length > 0 && row.findings.every((f) => UNOWNED_RE.test(String(f)))

/** Step 1: verify (git facts gathered here), the ownership-only findings judged, then the red-proof judgement for the items whose budget has orchestrator work. */
export function stage1(ctx) {
  if (!ctx.pr.verify) {
    const out = verify(ctx.doc, ctx.result, gatherGitFacts(ctx.doc, ctx.result, ctx.io), ctx.prior())
    ctx.pr.verify = out
    for (const it of out.items || []) {
      if (it.ok === false && !ownershipOnly(it)) ctx.stop(it.short, `verify: ${(it.findings || [])[0] || 'failed'}`)
    }
  }
  const unowned = (ctx.pr.verify.items || []).filter((it) => ownershipOnly(it) && ctx.live(it.short))
  if (unowned.length > 0 && !ctx.pr.unowned) {
    const inputs = {
      items: unowned.map((it) => ({
        short: it.short, worktree: findItem(ctx.plan, it.short).worktree,
        files: it.findings.map((f) => UNOWNED_RE.exec(String(f))[1]), findings: it.findings,
      })),
    }
    const judged = ctx.decide('unowned-writes', 'unowned-writes', inputs)
    if (judged === PENDING) return false
    ctx.pr.unowned = {}
    for (const row of inputs.items) {
      const verdict = judged === BAD ? null : judged.items.find((r) => r.short === row.short)
      if (verdict && verdict.verdict === 'declared') ctx.pr.unowned[row.short] = { reason: verdict.reason.trim(), files: row.files }
      else ctx.stop(row.short, `verify: ${row.findings[0]}`)
    }
  }
  const budget = (ctx.pr.verify.items || []).filter((it) => ctx.live(it.short) && redProofHasWork(it.redProof))
  if (budget.length === 0) return true
  const inputs = {
    baseSha: ctx.plan.baseSha,
    knownRed: ctx.pr.verify.knownRed || [],
    items: budget.map((it) => {
      const item = findItem(ctx.plan, it.short)
      return { short: it.short, worktree: item.worktree, shape: it.redProof.shape || null, commands: it.redProof.commands || [] }
    }),
  }
  const out = ctx.decide('red-proof', 'red-proof', inputs)
  if (out === PENDING) return false
  if (out === BAD) {
    for (const i of inputs.items) ctx.stop(i.short, 'red-proof judgement invalid twice')
    return true
  }
  ctx.pr.redProof = {}
  for (const r of out.items) {
    ctx.pr.redProof[r.short] = r
    if (!r.ok) ctx.stop(r.short, 'red-proof failed')
  }
  return true
}

/** Step 2: the notes audit over the saved lists. */
export function stage2(ctx) {
  if (ctx.pr.audit) return true
  const observed = []
  for (const item of ctx.plan.items) {
    const list = ctx.answer(`${item.short}/notes`)
    for (const row of dataOf(list).items || []) if (row && row.key) observed.push({ itemId: item.id, key: row.key })
  }
  const out = notesAudit(ctx.doc, observed, undefined, { result: ctx.result })
  ctx.pr.audit = out
  for (const it of out.items) if (!it.ok) ctx.stop(it.short, `notes-audit missing ${it.missing.join(', ')}`)
  return true
}

/** Step 3: the dispatch-provenance note (provenance lines) and the closure record (closure lines judged). */
export function stage3(ctx) {
  const items = ctx.plan.items
  const runView = ctx.pr.run && (ctx.pr.run.run || ctx.pr.run)
  const openedAt = runView && typeof runView.openedAt === 'string' ? Date.parse(runView.openedAt) : NaN
  if (!ctx.pr.provenance) {
    const meta = collectDispatchMeta({
      io: ctx.io,
      roots: [`${ctx.io.homeDir()}/.claude/projects`],
      labels: dispatchMetaLabels(ctx.doc),
      since: Number.isNaN(openedAt) ? undefined : openedAt,
    })
    const method = ctx.state.method === 'B' || (ctx.doc.meta && ctx.doc.meta.method === 'B') ? 'B' : 'A'
    ctx.pr.provenance = provenance({ core: ctx.core, doc: ctx.doc, result: ctx.result, method, turns: ctx.state.turns, meta, warnings: [] })
    // The layers above the seats: the executor's coordinator and the launching session (its folder is the part
    // of a dispatch transcript before /subagents/). No transcript and no label: no line.
    let sessionTranscript
    for (const rec of Object.values(meta || {})) {
      const t = rec && typeof rec.transcript === 'string' ? rec.transcript.split(String.fromCharCode(92)).join('/') : ''
      const at = t.indexOf('/subagents/')
      if (at !== -1) {
        sessionTranscript = `${t.slice(0, at)}.jsonl`
        break
      }
    }
    const coordinator = ctx.executor.coordinatorLabel
    if (coordinator !== undefined || sessionTranscript !== undefined) {
      ctx.pr.layerMeters = layerMeters({
        io: ctx.io, runId: ctx.doc.args.runId, coordinator, roots: [`${ctx.io.homeDir()}/.claude/projects`],
        sessionTranscript, since: Number.isNaN(openedAt) ? undefined : openedAt, windowFlag: !Number.isNaN(openedAt), warnings: [],
      })
    }
    const byShort = {}
    for (const it of items) if (typeof ctx.pr.provenance[it.id] === 'string') byShort[it.short] = ctx.pr.provenance[it.id]
    ctx.files.push({
      path: `${ctx.runDir}/provenance.json`,
      text: JSON.stringify({ items: byShort, ...(ctx.pr.layerMeters ? { layerMeters: ctx.pr.layerMeters } : {}) }),
    })
  }
  const asked = items.filter((it) => {
    const schema = ctx.answer(`${it.short}/schema`)
    return schemaNote(schema, keyOf(it, 'closure-record')) && !stageOwns(it, keyOf(it, 'closure-record'))
  })
  let lines = null
  if (asked.length > 0) {
    const inputs = {
      items: asked.map((it) => {
        const v = (ctx.pr.verify.items || []).find((x) => x.short === it.short) || {}
        const a = (ctx.pr.audit.items || []).find((x) => x.short === it.short) || {}
        return { short: it.short, status: ctx.item(it.short).status, reason: ctx.item(it.short).reason, verifyFindings: v.findings || [], auditMissing: a.missing || [] }
      }),
      warnings: ctx.pr.verify.warnings || [],
    }
    lines = ctx.decide('closure-lines', 'closure-lines', inputs)
    if (lines === PENDING) return false
    if (lines === BAD) {
      for (const it of asked) ctx.stop(it.short, 'closure-lines judgement invalid twice')
      lines = null
    } else ctx.pr.runFriction = lines.runFriction
  }
  let waiting = false
  for (const it of items) {
    const schema = ctx.answer(`${it.short}/schema`)
    const dmKey = keyOf(it, 'dispatch-provenance')
    const dm = schemaNote(schema, dmKey)
    const line = ctx.pr.provenance[it.id]
    if (dm && typeof line === 'string' && !stageOwns(it, dmKey)) {
      // created once (expectedVersion 0); a version_conflict answer means the line is already there
      const op = { op: 'upsert', itemId: it.id, key: dmKey, role: dm.role || 'work', body: line, expectedVersion: 0 }
      if (upsertOrphanAware(ctx, `${it.short}/${dmKey}`, op) === PENDING) waiting = true
    }
    const stKey = keyOf(it, 'closure-record')
    const st = schemaNote(schema, stKey)
    // a seat owns this record, so step cannot write the declared ownership finding into its Deviations line
    if (st && stageOwns(it, stKey) && declaredOwnership(ctx)[it.short]) {
      const gap = `${it.short} ownership declared, Deviations not written`
      if (!ctx.gaps.includes(gap)) (ctx.pr.gaps = ctx.pr.gaps || []).push(gap)
    }
    const judged = lines && lines.items.find((x) => x.short === it.short)
    if (st && judged && !stageOwns(it, stKey)) {
      const op = { op: 'upsert', itemId: it.id, key: stKey, role: st.role || 'work', body: trackingBody(ctx, it, schema, judged) }
      const ans = upsertOrphanAware(ctx, `${it.short}/${stKey}-write`, op)
      if (ans === PENDING) waiting = true
      // Step 4 judges the hold on the body written here, not on the read taken before it
      else if (ans !== BAD && !firstError(ans)) (ctx.pr.trackingWritten = ctx.pr.trackingWritten || {})[it.short] = op.body
    }
  }
  if (ctx.pr.layerMeters) {
    const line = ctx.pr.layerMeters
    const runTag = ` run=${ctx.doc.args.runId}`
    const edit = (body) => {
      const lines = String(body || '').split('\n')
      const at = lines.findIndex((l) => l.startsWith('layer-meters=') && (l.endsWith(runTag) || l.includes(`${runTag} `)))
      if (at !== -1) lines[at] = line
      else {
        while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
        lines.push(line)
      }
      return lines.join('\n')
    }
    if (!parentMerge(ctx, 'dispatch-provenance', edit)) waiting = true
  }
  return !waiting
}
