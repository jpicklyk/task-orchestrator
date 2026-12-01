export const meta = {
  name: 'review-wave',
  description: 'Runs independent, lane-derived review agents across a wave of MCP work items already in the review phase — validates lane coverage, aggregates verdicts, and guards reviewer independence.',
  whenToUse: 'Never invoke this workflow bare. It is called by the review step of the front door with review-wave/args-v1; a bare or malformed call returns {started:false}.',
  phases: [{ title: 'Review' }],
}
// @core-begin
// @generated:tool-names-begin (scripts/gen-call-shapes.mjs; do not edit, run it to refresh)
const TOOL_NAMES = Object.freeze({
  ADVANCE: 'advance',
  CONFIG: 'config',
  DECISIONS_READ: 'decisions_read',
  DECISIONS_WRITE: 'decisions_write',
  DEPS_READ: 'deps_read',
  DEPS_WRITE: 'deps_write',
  DOCS_READ: 'docs_read',
  DOCS_WRITE: 'docs_write',
  ITEMS_READ: 'items_read',
  ITEMS_WRITE: 'items_write',
  NOTES_READ: 'notes_read',
  NOTES_WRITE: 'notes_write',
  REPORT: 'report',
  RUNS_READ: 'runs_read',
  RUNS_WRITE: 'runs_write',
})
// @generated:tool-names-end
// @generated:seat-rules-begin (scripts/gen-seat-rules.mjs; do not edit, run it to refresh)
const SEAT_RULES = Object.freeze({
  "capabilities": {
    "entry": "protocol.entry-seat",
    "inPhase": "protocol.in-phase-seat",
    "readOnly": "protocol.read-only-agent",
    "commit": "protocol.commit",
    "seatRows": [
      "planner",
      "implementer",
      "test-author",
      "reviewer",
      "declarations-extractor"
    ]
  },
  "roles": {
    "planner": {
      "protocol": "protocol.in-phase-seat",
      "defaults": [
        "planning-sweeps",
        "review-cited-claims",
        "seat-conduct"
      ]
    },
    "implementer": {
      "protocol": "protocol.entry-seat",
      "defaults": [
        "closure-notes",
        "commit-message",
        "seat-conduct"
      ]
    },
    "test-author": {
      "protocol": "protocol.in-phase-seat",
      "defaults": [
        "commit-message",
        "seat-conduct"
      ]
    },
    "reviewer": {
      "protocol": "protocol.read-only-agent",
      "defaults": [
        "review-scoping",
        "review-cited-claims",
        "seat-conduct"
      ]
    },
    "declarations-extractor": {
      "protocol": "protocol.read-only-agent",
      "defaults": [
        "declarations-extractor",
        "seat-conduct"
      ]
    },
    "work-seat": {
      "protocol": "protocol.in-phase-seat",
      "defaults": [
        "commit-message",
        "seat-conduct"
      ]
    },
    "queue-seat": {
      "protocol": "protocol.in-phase-seat",
      "defaults": [
        "seat-conduct"
      ]
    },
    "read-only": {
      "protocol": "protocol.read-only-agent",
      "defaults": [
        "seat-conduct"
      ]
    },
    "orchestrator": {
      "protocol": "protocol.orchestrator",
      "defaults": [
        "orchestration-discipline",
        "closure-notes",
        "feature-closure"
      ]
    }
  }
})
/**
 * seatRoleOf(stage) -> role | null (old path: a server without seatWrites; remove one release after seatWrites). stage = {seat, phase, output, enters, writes, notes}.
 * orchestrator: null; review phase: reviewer; a known output, else a known seat name (an `-a<n>` fix-cycle
 * suffix read as its base): that role; writes false with no notes: read-only; work phase: implementer when it
 * enters, else work-seat; otherwise queue-seat.
 */
function seatRoleOf(stage) {
  const s = stage && typeof stage === 'object' ? stage : {};
  const seat = typeof s.seat === 'string' ? s.seat : '';
  if (seat === 'orchestrator') return null;
  if (s.phase === 'review') return 'reviewer';
  const byOutput = {
    'planner-v1': 'planner',
    'implementer-v1': 'implementer',
    'test-author-v1': 'test-author',
    'declarations-v1': 'declarations-extractor',
  };
  if (typeof s.output === 'string' && Object.prototype.hasOwnProperty.call(byOutput, s.output)) return byOutput[s.output];
  const base = seat.replace(/-a[1-9][0-9]*$/, '');
  if (base === 'planner' || base === 'implementer' || base === 'test-author') return base;
  if (!s.writes && (!Array.isArray(s.notes) || s.notes.length === 0)) return 'read-only';
  if (s.phase === 'work') return s.enters ? 'implementer' : 'work-seat';
  return 'queue-seat';
}

/**
 * The role's own protocol key: its row's protocol, except that a stage that does not enter (enters === false)
 * on a row whose protocol is the implementer row's takes the work-seat row's protocol. null without a row.
 */
function seatRulesOwnProtocol(table, role, enters) {
  const roles = (table && table.roles) || {};
  const row = role ? roles[role] : null;
  if (!row) return null;
  const entryKey = roles.implementer ? roles.implementer.protocol : null;
  if (enters === false && entryKey && row.protocol === entryKey) {
    return roles['work-seat'] ? roles['work-seat'].protocol : null;
  }
  return row.protocol || null;
}

/**
 * seatProtocolFor(table, {enters, writes}) -> the protocol key a seat gets from its served facts: the entry
 * protocol when it enters, else the in-phase protocol when it writes, else the read-only one. null without
 * capabilities.
 */
function seatProtocolFor(table, facts) {
  const c = table && table.capabilities;
  if (!c) return null;
  const f = facts && typeof facts === 'object' ? facts : {};
  if (f.enters) return c.entry;
  return f.writes ? c.inPhase : c.readOnly;
}

/**
 * seatDefaultsRoleFor(table, seat) -> the role whose defaults row a seat name gets (its `-a<n>` fix-cycle suffix
 * stripped), when that name is one of capabilities.seatRows with a roles row; null (no defaults) otherwise.
 */
function seatDefaultsRoleFor(table, seat) {
  const c = table && table.capabilities;
  if (!c || typeof seat !== 'string') return null;
  const base = seat.replace(/-a[1-9][0-9]*$/, '');
  const roles = (table && table.roles) || {};
  return c.seatRows.includes(base) && roles[base] ? base : null;
}

/**
 * bindingListEntries(value, defaults, addSupported) -> {entries: [{k, from}], mode}
 * One reading of a binding list. An array replaces the defaults (from 'declared', mode 'declared'). When
 * addSupported is true, a plain object whose only own key is `add` holding an array gives the defaults
 * (from 'default') then the add entries (from 'declared'), mode 'added'. Anything else (absent, null, a
 * malformed object, an add form without the flag) gives the defaults, mode 'default'. A non-array defaults
 * reads as []. No dedupe or filtering here: each resolver keeps its own.
 */
function bindingListEntries(value, defaults, addSupported) {
  const base = Array.isArray(defaults) ? defaults : [];
  if (Array.isArray(value)) return { entries: value.map((k) => ({ k, from: 'declared' })), mode: 'declared' };
  if (
    addSupported === true &&
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === 1 &&
    Array.isArray(value.add)
  ) {
    return {
      entries: base.map((k) => ({ k, from: 'default' })).concat(value.add.map((k) => ({ k, from: 'declared' }))),
      mode: 'added',
    };
  }
  return { entries: base.map((k) => ({ k, from: 'default' })), mode: 'default' };
}

function seatRulesIsProtocol(k) {
  return typeof k === 'string' && k.indexOf('protocol.') === 0;
}

/**
 * seatRulesFor(table, {role, seat, enters, writes, declared, addSupported, noteRules, served, protocol}) -> {rules, degradations}
 * With writes true and capabilities.commit set, the commit protocol rule comes first (a writing seat that also
 * declares it lists it once; a non-writing seat that declares it gets the another-role drop below; an unserved
 * one is dropped and reported as `seat rule <k> not served (<seat>)`). Then the note-derived rules, then the seat's declared list (an array, `[]` is none; with addSupported an
 * `{add: [...]}` form extends the defaults) or else the role's defaults, deduped with order kept. A protocol key other than the role's own is dropped and reported as
 * `seat rule <k> dropped: protocol rule of another role (<seat>)`. served (a Set) filters: an unserved
 * declared key is reported as `seat rule <k> not served (<seat>)`, an unserved default is dropped silently;
 * served null filters nothing. protocol, when a string, is the seat's own protocol key (the served path) in
 * place of the role row's.
 */
function seatRulesFor(table, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const roles = (table && table.roles) || {};
  const row = o.role ? roles[o.role] : null;
  const own = typeof o.protocol === 'string' ? o.protocol : seatRulesOwnProtocol(table, o.role, o.enters);
  const served = o.served instanceof Set ? o.served : null;
  const seat = o.seat || o.role || 'seat';
  const commitKey = o.writes === true && table && table.capabilities ? table.capabilities.commit : null;
  const wanted = [];
  if (commitKey) wanted.push({ k: commitKey, from: 'declared' });
  for (const k of Array.isArray(o.noteRules) ? o.noteRules : []) wanted.push({ k, from: 'note' });
  for (const e of bindingListEntries(o.declared, row ? row.defaults : [], o.addSupported).entries) wanted.push({ k: e.k, from: e.from });
  const rules = [];
  const degradations = [];
  const seen = [];
  for (const w of wanted) {
    const k = w.k;
    if (typeof k !== 'string' || k === '' || seen.includes(k)) continue;
    seen.push(k);
    if (seatRulesIsProtocol(k) && k !== own && k !== commitKey) {
      degradations.push(`seat rule ${k} dropped: protocol rule of another role (${seat})`);
      continue;
    }
    if (served && !served.has(k)) {
      if (w.from === 'declared') degradations.push(`seat rule ${k} not served (${seat})`);
      continue;
    }
    rules.push(k);
  }
  return { rules, degradations };
}

/**
 * promptKeysFor(table, stage) -> string[]: the stage's own protocol key, then stage.rules without any other
 * protocol key (the commit protocol, capabilities.commit, is kept for a writing stage), deduped with order kept.
 * It adds no key: the commit protocol is resolved into stage.rules by seatRulesFor.
 */
function promptKeysFor(table, stage) {
  const s = stage && typeof stage === 'object' ? stage : {};
  if (typeof s.protocol === 'string') {
    // served path: the planner recorded the protocol key on the stage
    const c = (table && table.capabilities) || null;
    const commitKey = s.writes && c ? c.commit : null;
    const keys = [];
    const add = (k) => {
      if (typeof k === 'string' && k !== '' && !keys.includes(k)) keys.push(k);
    };
    add(s.protocol);
    for (const k of Array.isArray(s.rules) ? s.rules : []) {
      if (seatRulesIsProtocol(k) && k !== s.protocol && k !== commitKey) continue;
      add(k);
    }
    return keys;
  }
  const role = seatRoleOf(s);
  const own = seatRulesOwnProtocol(table, role, s.enters);
  const oldCommit = s.writes && table && table.capabilities ? table.capabilities.commit : null;
  const keys = [];
  const add = (k) => {
    if (typeof k === 'string' && k !== '' && !keys.includes(k)) keys.push(k);
  };
  add(own);
  for (const k of Array.isArray(s.rules) ? s.rules : []) {
    if (seatRulesIsProtocol(k) && k !== own && k !== oldCommit) continue;
    add(k);
  }
  return keys;
}
// @generated:seat-rules-end
// Default MCP entry key; plan.capabilities.mcpServerKey (from run-planner probe) overrides it.
const DEFAULT_MCP_SERVER_KEY = 'mcp-task-orchestrator'
const ENVELOPE_VERSION = 'envelope-v1'
const VERDICTS = ['pass', 'pass-with-observations', 'fail-blocking']
const INDEPENDENCE_MODES = ['independent', 'independent-degraded', 'not-independent', 'n/a']
const SKILL_MODES = ['invoke', 'method-on-diff']
const REQUIRED_FEATURES = ['seats', 'dispatchBySeat', 'rules']

/** Output schema catalog, keyed by output-schema id (a lane's declared output contract). */
const REVIEW_OUTPUT_SCHEMAS = {
  'review-v1': {
    type: 'object',
    required: ['verdict', 'findings', 'independence', 'notesFilled'],
    properties: {
      verdict: { enum: VERDICTS },
      findings: {
        type: 'array',
        items: {
          type: 'object',
          required: ['severity', 'confidence', 'file', 'line', 'expected', 'found'],
          properties: {
            severity: { enum: ['blocking', 'observation'] },
            confidence: { enum: ['high', 'medium', 'low'] },
            file: { type: 'string' },
            line: { type: 'integer' },
            expected: { type: 'string' },
            found: { type: 'string' },
          },
        },
      },
      independence: {
        type: 'object',
        required: ['mode', 'violations', 'evidence'],
        properties: {
          mode: { enum: INDEPENDENCE_MODES },
          violations: {
            type: 'array',
            items: {
              type: 'object',
              required: ['key', 'constraint'],
              properties: {
                key: { type: 'string' }, seat: { type: 'string' },
                constraint: { type: 'string' }, conflictingSeat: { type: 'string' },
                waived: { type: 'boolean' },
              },
            },
          },
          evidence: { type: 'string' },
        },
      },
      notesFilled: { type: 'array', items: { type: 'string' } },
    },
  },
  // A findings lane reports findings only; it never sets or changes the item verdict.
  'findings-v1': {
    type: 'object',
    required: ['findings', 'notesFilled'],
    properties: {
      findings: {
        type: 'array',
        items: {
          type: 'object',
          required: ['confidence', 'file', 'line', 'expected', 'found'],
          properties: {
            confidence: { enum: ['high', 'medium', 'low'] },
            file: { type: 'string' },
            line: { type: 'integer' },
            expected: { type: 'string' },
            found: { type: 'string' },
          },
        },
      },
      notesFilled: { type: 'array', items: { type: 'string' } },
    },
  },
}

/** normalizePath(p) -> string. Turns `\` into `/`, strips a leading `./`, lowercases a drive letter. */
function normalizePath(p) {
  let s = String(p).replace(/\\/g, '/')
  if (s.slice(0, 2) === './') s = s.slice(2)
  const m = /^([a-zA-Z]):\//.exec(s)
  if (m) s = m[1].toLowerCase() + s.slice(1)
  return s
}

function isAbsolutePath(p) {
  return /^\//.test(p) || /^[a-z]:\//i.test(p)
}

/**
 * normalizeArgs(raw) -> {ok:true, plan} | {ok:false, reason}
 * JSON-parses a string, validates the review-wave/args-v1 schema, and applies
 * per-item/per-stage defaults (worktree normalization, optionalReviewNotes,
 * declaredExceptions, deferred).
 */
function normalizeArgs(raw) {
  let parsed = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch (e) {
      return { ok: false, reason: 'invalid args: bad JSON' }
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'invalid args: not an object' }
  }

  const REQUIRED_TOP = ['contract', 'runId', 'rootId', 'baseSha', 'worktreeMode', 'entryMode', 'capabilities', 'items']
  for (const f of REQUIRED_TOP) {
    if (!(f in parsed)) return { ok: false, reason: `invalid args: missing ${f}` }
  }
  if (parsed.contract !== 'review-wave/args-v1') return { ok: false, reason: 'invalid args: bad contract' }
  if (typeof parsed.runId !== 'string' || !/^r-[A-Za-z0-9-]{4,40}$/.test(parsed.runId)) {
    return { ok: false, reason: 'invalid args: bad runId' }
  }
  if (typeof parsed.rootId !== 'string' || !parsed.rootId) return { ok: false, reason: 'invalid args: bad rootId' }
  if (typeof parsed.baseSha !== 'string' || !/^[0-9a-f]{7,40}$/.test(parsed.baseSha)) {
    return { ok: false, reason: 'invalid args: bad baseSha' }
  }
  if (parsed.worktreeMode !== 'shared' && parsed.worktreeMode !== 'per-item') {
    return { ok: false, reason: 'invalid args: bad worktreeMode' }
  }
  if (parsed.entryMode !== 'pre-entered') {
    return { ok: false, reason: 'invalid args: entryMode must be pre-entered' }
  }
  const caps = parsed.capabilities
  if (!caps || typeof caps !== 'object' || !Array.isArray(caps.features) || typeof caps.phase0Hooks !== 'boolean') {
    return { ok: false, reason: 'invalid args: bad capabilities' }
  }
  if (!Array.isArray(parsed.items) || parsed.items.length < 1) {
    return { ok: false, reason: 'invalid args: items must be a non-empty array' }
  }
  // serverRunId is optional: the open server run the reviewed items belong to (a review lane on a
  // run member writes under a seat token read from its stage's tokenFile).
  if (parsed.serverRunId !== undefined && parsed.serverRunId !== null &&
      (typeof parsed.serverRunId !== 'string' ||
       !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.serverRunId))) {
    return { ok: false, reason: 'invalid args: bad serverRunId' }
  }

  const ITEM_REQUIRED = ['id', 'short', 'type', 'configFingerprint', 'traits', 'worktree', 'stages', 'review']
  const REVIEW_REQUIRED = ['ownedFiles', 'commits', 'requiredReviewNotes']
  const STAGE_REQUIRED = ['seat', 'lane', 'phase', 'notes', 'writes', 'protocol', 'dispatch', 'output']
  const items = []
  for (const rawItem of parsed.items) {
    if (!rawItem || typeof rawItem !== 'object') return { ok: false, reason: 'invalid args: bad item' }
    for (const f of ITEM_REQUIRED) {
      if (!(f in rawItem)) return { ok: false, reason: `invalid args: item missing ${f}` }
    }
    if (typeof rawItem.short !== 'string' || !/^[0-9a-f]{8}$/.test(rawItem.short)) {
      return { ok: false, reason: 'invalid args: bad short' }
    }
    if (!Array.isArray(rawItem.traits)) return { ok: false, reason: 'invalid args: bad traits' }
    if ('itemTraits' in rawItem && rawItem.itemTraits !== undefined && !Array.isArray(rawItem.itemTraits)) {
      return { ok: false, reason: 'invalid args: bad itemTraits' }
    }
    if (!Array.isArray(rawItem.stages) || rawItem.stages.length < 1) {
      return { ok: false, reason: 'invalid args: item stages must be a non-empty array' }
    }
    const rawReview = rawItem.review
    if (!rawReview || typeof rawReview !== 'object') {
      return { ok: false, reason: `invalid args: review missing ${REVIEW_REQUIRED[0]}` }
    }
    for (const f of REVIEW_REQUIRED) {
      if (!(f in rawReview)) return { ok: false, reason: `invalid args: review missing ${f}` }
    }
    for (const st of rawItem.stages) {
      if (!st || typeof st !== 'object') return { ok: false, reason: 'invalid args: bad stage' }
      for (const f of STAGE_REQUIRED) {
        if (!(f in st)) return { ok: false, reason: `invalid args: stage missing ${f}` }
      }
      if (st.phase !== 'review') return { ok: false, reason: 'invalid args: bad stage phase' }
      if (st.writes !== false) return { ok: false, reason: 'invalid args: stage writes must be false' }
      if (st.protocol !== SEAT_RULES.roles.reviewer.protocol) return { ok: false, reason: 'invalid args: bad stage protocol' }
      if (typeof st.output !== 'string' || !Object.prototype.hasOwnProperty.call(REVIEW_OUTPUT_SCHEMAS, st.output)) {
        return { ok: false, reason: 'invalid args: bad stage output' }
      }
      if (st.after !== undefined &&
          (!Array.isArray(st.after) || st.after.some((x) => typeof x !== 'string' || x === ''))) {
        return { ok: false, reason: 'invalid args: bad stage after' }
      }
      if (st.skillMode !== undefined && !SKILL_MODES.includes(st.skillMode)) {
        return { ok: false, reason: 'invalid args: bad stage skillMode' }
      }
      if (st.tokenFile !== undefined && st.tokenFile !== null && (typeof st.tokenFile !== 'string' || st.tokenFile === '')) {
        return { ok: false, reason: 'invalid args: bad stage tokenFile' }
      }
      if (st.tokenFile && !parsed.serverRunId) {
        return { ok: false, reason: 'invalid args: stage tokenFile requires serverRunId' }
      }
    }
    items.push(
      Object.assign({}, rawItem, {
        worktree: normalizePath(rawItem.worktree),
        review: Object.assign({}, rawReview, {
          optionalReviewNotes: Array.isArray(rawReview.optionalReviewNotes) ? rawReview.optionalReviewNotes : [],
          declaredExceptions: typeof rawReview.declaredExceptions === 'string' ? rawReview.declaredExceptions : '',
        }),
      })
    )
  }

  for (const f of REQUIRED_FEATURES) {
    if (!caps.features.includes(f)) {
      return { ok: false, reason: `server lacks ${f}; front door must use its fallback` }
    }
  }

  const plan = Object.assign({}, parsed, {
    items,
    deferred: Array.isArray(parsed.deferred) ? parsed.deferred : [],
  })
  return { ok: true, plan }
}

function preflightItem(item) {
  if (!isAbsolutePath(item.worktree)) return 'worktree not absolute'
  if (Array.isArray(item.waitsFor) && item.waitsFor.length > 0) return 'waitsFor not allowed in review-wave'
  for (const st of item.stages) {
    if (Array.isArray(st.extraLockKeys) && st.extraLockKeys.length > 0) {
      return 'extraLockKeys not allowed in review-wave'
    }
    if (Array.isArray(st.readsExclude) && st.readsExclude.length > 0) {
      return 'readsExclude not allowed in review-wave'
    }
  }
  const lanesSeen = new Set()
  for (const st of item.stages) {
    if (lanesSeen.has(st.lane)) return `duplicate lane ${st.lane}`
    lanesSeen.add(st.lane)
  }
  for (const st of item.stages) {
    for (const x of st.after || []) {
      if (x === st.lane || !lanesSeen.has(x)) return `lane ${st.lane} after ${x} names no sibling lane`
    }
  }
  const unscheduled = new Set(item.stages.map((s) => s.lane))
  for (let progressed = true; progressed && unscheduled.size > 0;) {
    progressed = false
    for (const st of item.stages) {
      if (unscheduled.has(st.lane) && (st.after || []).every((x) => !unscheduled.has(x))) {
        unscheduled.delete(st.lane)
        progressed = true
      }
    }
  }
  const cyclic = item.stages.find((s) => unscheduled.has(s.lane))
  if (cyclic) return `after cycle at lane ${cyclic.lane}`
  if (!item.stages.some((s) => s.output === 'review-v1')) return 'no review lanes'
  const reviewLanes = item.stages
  for (const st of reviewLanes) {
    if (!st.notes || st.notes.length === 0) return `lane ${st.lane} owns no notes`
  }
  const allowed = new Set((item.review.requiredReviewNotes || []).concat(item.review.optionalReviewNotes || []))
  const owner = new Map()
  for (const st of reviewLanes) {
    for (const key of st.notes) {
      if (!allowed.has(key)) return `lane ${st.lane} note ${key} is not a review note`
      if (owner.has(key)) return `note ${key} in multiple lanes`
      owner.set(key, st.lane)
    }
  }
  const uncovered = (item.review.requiredReviewNotes || []).filter((k) => !owner.has(k))
  if (uncovered.length > 0) return `uncovered required review note(s) ${uncovered.join(', ')}`
  return null
}

/**
 * preflight(plan) -> {runnable:item[], refused:[{id, reason}]}
 * Defensive per-item checks: absolute worktree, no waitsFor/extraLockKeys/readsExclude,
 * lane uniqueness and lane coverage of required review notes. Reviewer independence is the
 * server's: it enforces seat lanes and reports independent_of findings in gateStatus.violations.
 */
function preflight(plan) {
  const runnable = []
  const refused = []
  for (const item of plan.items) {
    const reason = preflightItem(item)
    if (reason) refused.push({ id: item.id, reason })
    else runnable.push(item)
  }
  return { runnable, refused }
}

/** laneSchema(outputId) -> JSON schema for the common envelope, entry limited to {alreadyInPhase, previousRole}. */
function laneSchema(outputId) {
  return {
    type: 'object',
    required: ['status', 'reason', 'notes', 'commits', 'files', 'modelReported', 'output'],
    properties: {
      status: { enum: ['done', 'stopped', 'deferred'] },
      reason: { type: 'string' },
      entry: {
        type: 'object',
        properties: { alreadyInPhase: { type: 'boolean' }, previousRole: { type: 'string' } },
      },
      notes: {
        type: 'array',
        items: {
          type: 'object',
          required: ['key'],
          properties: {
            key: { type: 'string' }, seat: { type: 'string' },
            chars: { type: 'integer' }, warning: { type: 'string' },
          },
        },
      },
      commits: {
        type: 'object', required: ['pre', 'post'],
        properties: { pre: { type: 'string' }, post: { type: 'string' } },
      },
      files: { type: 'array', items: { type: 'string' } },
      rulesFetched: {
        type: 'array',
        items: {
          type: 'object', required: ['key', 'rulesVersion'],
          properties: { key: { type: 'string' }, rulesVersion: { type: 'string' } },
        },
      },
      modelReported: { type: 'string' },
      output: REVIEW_OUTPUT_SCHEMAS[outputId],
    },
  }
}

/** Part 1: seat line. */
function promptSeatLine(plan, item, stage) {
  const title = item.title || item.short
  return `SEAT: ${stage.seat} for item ${item.id} (${item.short}) "${title}". Lane ${stage.lane}. Run ${plan.runId}.`
}

/** Part 2: worktree scope + shell discipline + read-only reminder. */
function promptScope(plan, item) {
  const proj = plan.project || {}
  const lines = [`WORKTREE: ${item.worktree}`]
  if (proj.searchScope) lines.push(`SEARCH SCOPE: ${proj.searchScope}`)
  if (proj.scratchDir) lines.push(`SCRATCHPAD: ${proj.scratchDir}`)
  if (proj.shell) lines.push(`SHELL: ${proj.shell}`)
  lines.push('Never prefix a command with cd — use absolute paths or git -C <worktree>.')
  lines.push('Never run a bare find / or other unscoped filesystem walk.')
  lines.push('Leave no background commands running when you return.')
  lines.push('READ-ONLY lane: edit no file, commit nothing.')
  return lines.join('\n')
}

/** Part 3: tool selection. notes_write only for a note-owning lane; advance and items_write never named. */
function promptTools(plan, stage) {
  const names = [TOOL_NAMES.ITEMS_READ, TOOL_NAMES.NOTES_READ, TOOL_NAMES.CONFIG]
  if (stage.notes && stage.notes.length > 0) names.push(TOOL_NAMES.NOTES_WRITE)
  const prefix = `mcp__${mcpServerKey(plan)}__`
  return (
    `TOOLS: load with ToolSearch select:${names.map((n) => prefix + n).join(',')}. ` +
    'If that finds nothing, search ToolSearch for "task-orchestrator".'
  )
}

/** The registered MCP entry key: plan.capabilities.mcpServerKey when a non-empty string, else the default. */
function mcpServerKey(plan) {
  const key = plan && plan.capabilities && plan.capabilities.mcpServerKey
  return typeof key === 'string' && key !== '' ? key : DEFAULT_MCP_SERVER_KEY
}

/**
 * Part 4: seat token, a lane of a bound server run only. Names the token FILE, never the token.
 * Lanes that share a seat share one assignment and one token file, so a lane never ends its seat:
 * the run's orchestrator's post-run sweep does.
 */
function promptSeatToken(plan, stage) {
  if (!plan.serverRunId || !stage.tokenFile) return ''
  return [
    `SEAT TOKEN: run ${plan.serverRunId}. The ${stage.seat} seat token is the single line in the file ${normalizePath(stage.tokenFile)}. ` +
      'Read it with your file tool, trim it, and pass it as the top-level seatToken field of every task-orchestrator call you make, reads included. ' +
      'In Code Mode, read the token file again inside each REPL script that makes a call; never keep the token in a variable a later script may reuse.',
    'Never print, quote, echo, log or commit the token or the file content, and never copy it into a note or your final message.',
    'A call refused unauthenticated ("The seat token is not accepted.") means the seat was superseded or ended: stop and return ' +
      'status "stopped", reason "seat-token-rejected". Never end the seat yourself: sibling lanes may share it, and the orchestrator of the run ends it.',
  ].join('\n')
}

/** Part 5: owned notes / sibling notes. */
function promptOwnedNotes(item, stage) {
  const owned = (stage.notes || []).join(', ') || 'none'
  const sibling = []
  for (const st of item.stages) {
    if (st.lane === stage.lane) continue
    for (const k of st.notes || []) sibling.push(k)
  }
  const siblingStr = sibling.join(', ') || 'none'
  return (
    `NOTES: this lane owns [${owned}]. Sibling lanes own [${siblingStr}] — not yours.\n` +
    'Always pass keys:[...] on every notes_read list call.'
  )
}

/** Part 6: rule fetch by key. */
function promptRules(plan, stage) {
  // Keys from the seat rule table (generated region SEAT_RULES): a review stage (normalizeArgs checks its phase)
  // takes the reviewer's protocol key, then the lane's rules.
  const keys = promptKeysFor(SEAT_RULES, stage)
  const protocolKey = keys[0]
  const skillKeys = Array.isArray(stage.skills) ? stage.skills : []
  const seatSkills = Array.isArray(stage.seatSkills) ? stage.seatSkills.filter((x) => typeof x === 'string' && x !== '') : []
  const lines = [
    `RULES: fetch each key below via config(ops:[{op:"rules", rootId:"${plan.rootId}", key:<key>}]) and follow the returned body over anything paraphrased here.`,
    `Keys: ${keys.join(', ')}.`,
    ...(seatSkills.length ? [`SEAT SKILLS: invoke each skill below with the Skill tool, in this order, before your seat's first file edit or note write: ${seatSkills.join(', ')}.`] : []),
    'A not_found result for a key falls back to this stage\'s skills entry of the same name' +
      (skillKeys.length ? ` (${skillKeys.join(', ')})` : '') +
      ', then the note guidance from items_read(select:"schema", itemId, fields:["guidance"]).',
    `A missing PROTOCOL key (${protocolKey}) is fatal: status stopped, reason "rule ${protocolKey} unavailable".`,
    'Record every key you fetched, with its rulesVersion, under the envelope\'s rulesFetched.',
  ]
  return lines.join('\n')
}

/** Part 7: drift pin, omitted for schema-free items and lanes with no owned notes. */
function promptDriftPin(item, stage) {
  if (item.schemaFree || !stage.notes || stage.notes.length === 0) return ''
  const lines = [
    `DRIFT PIN: before your first write, call items_read(select:"schema", itemId:"${item.id}").`,
    `Its configFingerprint must equal ${item.configFingerprint}.`,
  ]
  if (item.itemTraits !== undefined) {
    lines.push(`items_read(select:"get", itemId) -> traits (the item's top-level traits array) must equal ${JSON.stringify(item.itemTraits)}.`)
  } else {
    lines.push(`For reference, traits: ${JSON.stringify(item.traits || [])}.`)
  }
  lines.push('A mismatch means write nothing and return status "stopped", reason "schema-changed".')
  return lines.join('\n')
}

/** Part 8: per-element results and the error vocabulary, constant. */
function promptResults() {
  return [
    'RESULTS: a write tool answers data.results[i], one entry per ops[] element; read each element\'s own ok and ' +
      'data.results[i].error (code, detail, fix). A call-level partial_failure only means "an element failed, look per ' +
      'element"; an atomic batch (atomic: true) is the exception and answers the failing element\'s own error with error.index.',
    'ERRORS: retried: unavailable, once (CONFIG RETRY). Never retried: run_paused {pauseReason, pauseDecisionId} (a director or ' +
      'a human answers; return status "stopped", reason "run_paused"), note_owned_by_other {ownerSeat}, seat_forbidden, ' +
      'not_claim_holder, decision_closed, forbidden, not_found.',
  ].join('\n')
}

/** Part 9: config-unavailable retry, constant. */
function promptConfigRetry() {
  return (
    'CONFIG RETRY: on an unavailable failure (kind shedding), retry once after one intervening read call ' +
    '— no sleep. A second failure returns status "deferred", reason "config-unavailable".'
  )
}

/** Part 10: inline note bodies, only for a note-owning lane. */
function promptInlineBodies(stage) {
  if (!stage.notes || stage.notes.length === 0) return ''
  return (
    'NOTE BODIES: pass body inline on every notes_write upsert (ops:[{op:"upsert", itemId, key, role, body}]). ' +
    'Never use bodyFromFile. Re-trim and re-upsert if a result element carries a warning.'
  )
}

/** Part 10: content diff per owned-file group, plus boundary checks and declared exceptions for review-v1 lanes. */
function promptDiff(plan, item, stage) {
  const owned = item.review.ownedFiles || {}
  const lines = []
  for (const group of ['implementer', 'testAuthor', 'docs']) {
    const files = owned[group] || []
    if (files.length === 0) continue
    lines.push(`DIFF ${group}: git -C ${item.worktree} diff ${plan.baseSha}..HEAD -- ${files.join(' ')}`)
  }
  if (stage.output === 'review-v1') {
    const commits = item.review.commits || {}
    for (const group of ['implementer', 'testAuthor', 'fixtureRepairs']) {
      for (const sha of commits[group] || []) {
        lines.push(`BOUNDARY: git -C ${item.worktree} show --stat ${sha}`)
      }
    }
    if (item.review.declaredExceptions) {
      lines.push(`DECLARED EXCEPTIONS: ${item.review.declaredExceptions}`)
    }
  }
  return lines.join('\n')
}

/** Part 12: independence context, review-v1 lanes only. */
function promptIndependence(item, stage) {
  if (stage.output !== 'review-v1') return ''
  return (
    `INDEPENDENCE: call items_read(select:"context", itemId:"${item.id}") and read gateStatus.violations ` +
    '(present when the schema declares independent_of; each names seats only). The server enforces each seat\'s lane, ' +
    'so who wrote a note is its seat. Record independence.mode and copy the violations.'
  )
}

/** Part 12: lane mode: the branch-scoped skill filter, set by the note's skill_mode (stage.skillMode). */
function promptLaneMode(stage) {
  const lines = []
  const skillNames = Array.isArray(stage.skills) ? stage.skills : []
  if (stage.skillMode === 'method-on-diff') {
    const label = skillNames.length > 0 ? `BRANCH-SCOPED SKILL ${skillNames.join(', ')}` : 'BRANCH-SCOPED SKILL'
    lines.push(
      `${label}: apply its method to the DIFF lines above (the built-in command diffs the session cwd, which is empty for a worktree branch); keep only findings whose file ` +
        'is in this item\'s owned files, and record the filter in your note (findings total, kept, dropped, dropped files).'
    )
  }
  return lines.join('\n\n')
}

/** Part 13: entry verification and, for review-v1 lanes, the verdict contract. */
function promptEntryVerdict(stage) {
  const lines = [
    'ENTRY: call items_read(select:"context", itemId) first. item.role must be "review": report entry.alreadyInPhase true. ' +
      'Otherwise write nothing and return status "stopped", reason "not in review". Never call advance.',
  ]
  if (stage.output === 'review-v1') {
    lines.push(
      `VERDICT: set output.verdict to one of ${JSON.stringify(VERDICTS)}. ` +
        "independence.mode === 'not-independent' forces verdict fail-blocking."
    )
  } else if (stage.output === 'findings-v1') {
    lines.push(
      'FINDINGS LANE: return output.findings and output.notesFilled only. This lane sets no verdict, and its findings never decide the verdict of the item.'
    )
  }
  return lines.join('\n')
}

/** Part 14: return contract. */
function promptReturn(stage) {
  return `RETURN: return the structured envelope (${stage.output}); notes are the report. Each notes[] entry is {key, chars?, warning?}.`
}

/**
 * lanePrompt(plan, item, stage) -> string
 * Joins the 14 non-empty prompt parts with a blank line between them.
 */
function lanePrompt(plan, item, stage) {
  const parts = [
    promptSeatLine(plan, item, stage),
    promptScope(plan, item),
    promptTools(plan, stage),
    promptSeatToken(plan, stage),
    promptOwnedNotes(item, stage),
    promptRules(plan, stage),
    promptDriftPin(item, stage),
    promptResults(),
    promptConfigRetry(),
    promptInlineBodies(stage),
    promptDiff(plan, item, stage),
    promptIndependence(item, stage),
    promptLaneMode(stage),
    promptEntryVerdict(stage),
    promptReturn(stage),
  ]
  return parts.filter((p) => p && p.length > 0).join('\n\n')
}

/**
 * mapLaneResult(stage, env) -> {status, reason, verdict}
 * Precedence: null envelope; schema-changed; config-unavailable; missing/false entry;
 * env.status stopped|deferred; review-v1 with a missing
 * required notesFilled key; else done, verdict forced fail-blocking on not-independent.
 */
function mapLaneResult(stage, env) {
  if (env === null || env === undefined) return { status: 'stopped', reason: 'agent returned null', verdict: null }
  if (env.reason === 'schema-changed') return { status: 'stopped', reason: 'schema-changed', verdict: null }
  if (env.reason === 'config-unavailable') return { status: 'deferred', reason: 'config-unavailable', verdict: null }
  if (!env.entry || env.entry.alreadyInPhase !== true) {
    return { status: 'stopped', reason: 'not in review', verdict: null }
  }
  if (env.status === 'stopped' || env.status === 'deferred') {
    return { status: env.status, reason: env.reason, verdict: null }
  }
  const notesFilled = (env.output && env.output.notesFilled) || []
  const missingKey = (stage.notes || []).find((k) => !notesFilled.includes(k))
  if (missingKey !== undefined) {
    return { status: 'stopped', reason: `note ${missingKey} missing`, verdict: null }
  }
  if (stage.output === 'findings-v1') return { status: 'done', reason: env.reason, verdict: null }
  const mode = env.output && env.output.independence && env.output.independence.mode
  const verdict = mode === 'not-independent' ? 'fail-blocking' : env.output && env.output.verdict
  return { status: 'done', reason: env.reason, verdict }
}

/**
 * aggregateVerdict(laneResults) -> {status, verdict, reason}
 * laneResults in args order, each {lane, output, status, reason, verdict}. Verdicts come from
 * output:'review-v1' lanes only; a stopped or deferred lane of any output still stops the item (its notes are unfilled).
 */
function aggregateVerdict(laneResults) {
  const considered = laneResults.filter((r) => r.output === 'review-v1')
  const failLanes = considered.filter((r) => r.verdict === 'fail-blocking').map((r) => r.lane)
  if (failLanes.length > 0) {
    return { status: 'stopped', verdict: 'fail-blocking', reason: `review-fail ${failLanes.join(',')}` }
  }
  const bad = laneResults.find((r) => r.status === 'stopped' || r.status === 'deferred')
  if (bad) {
    const laneReason = bad.reason
    const verbatim =
      laneReason === 'schema-changed' || laneReason === 'config-unavailable' ||
      (typeof laneReason === 'string' && laneReason.indexOf('note ') === 0)
    const reason = verbatim ? laneReason : `${bad.lane} ${laneReason}`
    return { status: bad.status, verdict: null, reason }
  }
  if (considered.length === 0) return { status: 'stopped', verdict: null, reason: 'no review lanes' }
  if (considered.some((r) => r.verdict === 'pass-with-observations')) {
    return { status: 'done', verdict: 'pass-with-observations', reason: 'review passed with observations' }
  }
  return { status: 'done', verdict: 'pass', reason: 'review passed' }
}

/**
 * dispatchTag({model?, effort?}) -> '[<model>/<effort>]' | '[<model>]' | '[inherit]'. The label
 * suffix that shows the assigned model and effort wherever the label is displayed (the workflow
 * pane, the background-task list); 'inherit' makes an unset model visible instead of silent.
 */
function dispatchTag(d) {
  const model = d && d.model ? d.model : 'inherit'
  return d && d.effort ? `[${model}/${d.effort}]` : `[${model}]`
}

function laneAgentOpts(stage, item, plan) {
  const phase = 'Review' // locally bound so this key is not a free runtime-global reference
  const opts = { label: `${stage.lane}:${item.short} ${dispatchTag(stage.dispatch)}`, phase, schema: laneSchema(stage.output) }
  if (stage.dispatch) {
    if (stage.dispatch.model) opts.model = stage.dispatch.model
    if (stage.dispatch.effort) opts.effort = stage.dispatch.effort
    if (stage.dispatch.agent) opts.agentType = stage.dispatch.agent
  }
  return opts
}

function emptyLaneResult(stage, status, reason, agentTypeFallback) {
  return {
    lane: stage.lane, output: stage.output, status, reason, verdict: null,
    notes: [], findingsCount: 0, findings: [], modelReported: '', agentTypeFallback: !!agentTypeFallback,
    rawOutput: null,
  }
}

async function callLane(plan, item, stage, deps) {
  const prompt = lanePrompt(plan, item, stage)
  const opts = laneAgentOpts(stage, item, plan)
  let env
  let agentTypeFallback = false
  try {
    env = await deps.agent(prompt, opts)
  } catch (e) {
    if (opts.agentType) {
      const retryOpts = Object.assign({}, opts)
      delete retryOpts.agentType
      try {
        env = await deps.agent(prompt, retryOpts)
        agentTypeFallback = true
      } catch (e2) {
        return emptyLaneResult(stage, 'stopped', `agent threw: ${e2 && e2.message}`, true)
      }
    } else {
      return emptyLaneResult(stage, 'stopped', `agent threw: ${e && e.message}`, false)
    }
  }
  const mapped = mapLaneResult(stage, env)
  const findings = (env && env.output && env.output.findings) || []
  return {
    lane: stage.lane, output: stage.output, status: mapped.status, reason: mapped.reason,
    verdict: mapped.verdict, notes: (env && env.notes) || [], findingsCount: findings.length,
    findings, modelReported: (env && env.modelReported) || '', agentTypeFallback,
    rawOutput: (env && env.output) || null,
  }
}

/**
 * runItem(plan, item, deps) -> {id, short, status, verdict, reason, lanes, observations}
 * deps = {agent, log}. A lane starts once every lane in its `after` has settled (any status); a lane with no
 * `after` starts at once. `lanes` and `observations` are ordered by the item's own stages.
 */
async function runItem(plan, item, deps) {
  const stages = item.stages
  const byLane = new Map(stages.map((st) => [st.lane, st]))
  const started = new Map()
  const launch = (st) => {
    if (!started.has(st.lane)) {
      started.set(
        st.lane,
        (async () => {
          await null // register before resolving siblings
          const named = (st.after || []).filter((x) => x !== st.lane && byLane.has(x))
          await Promise.all(named.map((x) => launch(byLane.get(x))))
          return callLane(plan, item, st, deps)
        })()
      )
    }
    return started.get(st.lane)
  }
  const laneResults = await Promise.all(stages.map((st) => launch(st)))

  // Args order, not completion order (aggregateVerdict/observations/lanes must be deterministic).
  const orderedResults = laneResults
  const agg = aggregateVerdict(orderedResults)
  const observations = []
  for (const r of orderedResults) {
    if (!r || r.output !== 'review-v1') continue
    for (const f of r.findings || []) {
      if (f.severity === 'observation') {
        observations.push({
          lane: r.lane, severity: f.severity, confidence: f.confidence,
          file: f.file, line: f.line, expected: f.expected, found: f.found,
        })
      }
    }
  }

  return {
    id: item.id, short: item.short, status: agg.status, verdict: agg.verdict, reason: agg.reason,
    lanes: orderedResults.map((r) => ({
      lane: r.lane, output: r.output, status: r.status, verdict: r.verdict, reason: r.reason, notes: r.notes,
      findingsCount: r.findingsCount, findings: r.findings, modelReported: r.modelReported,
      agentTypeFallback: r.agentTypeFallback,
    })),
    observations,
  }
}

/**
 * runReview(plan, deps) -> {contract:'review-wave/result-v1', started:true, runId, serverRunId, items, refused, deferred}
 * deps = {agent, parallel, log, phase?}. Runs preflight, then ONE parallel() over one
 * runItem thunk per runnable item — no cross-item edges, locks, or milestones, and
 * deps.phase is never called (review-wave has a single phase, 'Review').
 */
async function runReview(plan, deps) {
  // Locally bound so the object-literal keys below are not free runtime-global references.
  const agent = deps.agent
  const log = deps.log
  const pf = preflight(plan)
  const thunks = pf.runnable.map((item) => () => runItem(plan, item, { agent, log }))
  const items = await deps.parallel(thunks)
  return {
    contract: 'review-wave/result-v1', started: true, runId: plan.runId, serverRunId: plan.serverRunId || null,
    items, refused: pf.refused, deferred: plan.deferred || [],
  }
}
// @core-end
const R = normalizeArgs(args)
if (!R.ok) return { started: false, reason: R.reason }
return await runReview(R.plan, { agent, parallel, phase, log })
