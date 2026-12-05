// Tests for the director skill, agent file and docs (item 8aee9676, S12-S14 / AC9-AC11). Oracles: task-scope
// Build 3-5 and Amendment A1 (O1-O10, agent and docs oracles). Files are read at test runtime; assertion
// messages name the missing item, never echo file content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIRECTOR_RUNS_WRITE_OPS, DIRECTOR_DECISIONS_WRITE_OPS, DIRECTOR_HOST_MCP_ALLOW, DIRECTOR_BASH_ALLOW } from '../director-guard.mjs';
import { parseToCallBlocks, checkToCall, RETIRED_3X_TOOLS } from '../../scripts/lib/contract-checks.mjs';

const rdPath = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const rd = (rel) => readFileSync(rdPath(rel), 'utf-8');
const SKILL = rd('../../skills/director/SKILL.md');
const AGENT = rd('../../agents/director.md');
const COVERAGE = rd('../../skills/director/references/guard-coverage.md');
const README = rd('../README.md');
const CHANGELOG = rd('../../../../CHANGELOG.md');
const GUIDE = rd('../../../../current/docs/integration-guides/plugin-skills-hooks.md');
const CATALOG = JSON.parse(rd('../lib/tool-catalog.json'));

function frontmatter(text) {
  assert.ok(text.startsWith('---'), 'file starts with frontmatter fence');
  const lines = text.split(/\r?\n/);
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  assert.ok(end > 0, 'frontmatter closing fence');
  return lines.slice(1, end).join('\n');
}
const has = (text, needle) => assert.ok(text.includes(needle), 'missing: ' + needle);

// ---- S12 ----
test('S12 O1: skill frontmatter', () => {
  const fm = frontmatter(SKILL);
  assert.match(fm, /^name:\s*director\s*$/m);
  const desc = fm.split('\n').find((l) => l.startsWith('description:'));
  assert.ok(desc, 'description line');
  for (const t of ['director mode', 'become the director', 'run the board', 'show open decisions', 'answer decisions']) {
    assert.ok(desc.toLowerCase().includes(t), 'description trigger: ' + t);
  }
  assert.match(fm, /^argument-hint:.*\boff\b/m);
});

// Anthropic's Agent Skills best practices (platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices):
// keep the SKILL.md body under 500 lines; keep references one level deep from SKILL.md; give a reference file over
// 100 lines a table of contents; frontmatter name at most 64 characters (lowercase letters, digits, hyphens),
// description at most 1024 characters.
test('S12 O2: the skill follows the Agent Skills size and structure guidance', () => {
  const lines = SKILL.split(/\r?\n/);
  const fmEnd = lines.indexOf('---', 1);
  assert.ok(lines[0] === '---' && fmEnd > 0, 'frontmatter block');
  const body = lines.slice(fmEnd + 1);
  assert.ok(body.length < 500, 'SKILL.md body is ' + body.length + ' lines; the guidance is under 500');
  const fm = frontmatter(SKILL);
  const name = (fm.match(/^name:\s*(.+?)\s*$/m) || [])[1];
  assert.ok(name && name.length <= 64 && /^[a-z0-9-]+$/.test(name), 'name: ' + name);
  // A folded or literal scalar (`description: >` or `|`) continues on the indented lines below it.
  const fmLines = fm.split(/\r?\n/);
  const at = fmLines.findIndex((l) => l.startsWith('description:'));
  let desc = at < 0 ? '' : fmLines[at].slice('description:'.length).trim();
  if (/^[>|][-+]?$/.test(desc)) {
    const cont = [];
    for (let i = at + 1; i < fmLines.length && /^\s+\S/.test(fmLines[i]); i++) cont.push(fmLines[i].trim());
    desc = cont.join(' ');
  }
  desc = desc.replace(/^"|"$/g, '');
  assert.ok(desc.length > 1 && desc.length <= 1024, 'description is ' + desc.length + ' characters');
  const refDir = rdPath('../../skills/director/references');
  const refs = readdirSync(refDir).filter((x) => x.endsWith('.md'));
  for (const f of refs) {
    // One level deep: every reference is reachable straight from SKILL.md, so none is found only through another.
    assert.ok(SKILL.includes('references/' + f), 'SKILL.md links ' + f + ' directly (one level deep)');
    const ref = readFileSync(join(refDir, f), 'utf8').split(/\r?\n/);
    if (ref.length > 100) assert.ok(ref.slice(0, 20).some((l) => /^\s*- \[[^\]]+\]\(#/.test(l)), f + ' is over 100 lines and needs a table of contents at the top');
  }
});

test('S12 O3: to-call blocks parse, use the director profile and validate', () => {
  const blocks = parseToCallBlocks(SKILL);
  assert.ok(blocks.length >= 5, 'block count ' + blocks.length);
  const pairs = new Set();
  for (const b of blocks) {
    assert.equal(b.error, undefined, 'block at line ' + b.line + ' parse error');
    assert.equal(b.value.profile, 'director', 'block at line ' + b.line + ' profile');
    assert.deepEqual(checkToCall(b.value, CATALOG), [], 'block at line ' + b.line + ' catalog check');
    pairs.add(b.value.tool + ' ' + (b.value.select || b.value.op));
  }
  for (const p of ['runs_read list', 'runs_read frontier', 'decisions_read list', 'report rollup', 'items_read blocked', 'items_read overview', 'decisions_write answer', 'decisions_write withdraw']) {
    assert.ok(pairs.has(p), 'missing to-call block: ' + p);
  }
  const list = blocks.find((b) => b.value.tool === 'runs_read' && b.value.select === 'list');
  assert.ok(list, 'runs_read list block');
  assert.equal(list.value.args.status, 'open');
  const statuses = blocks.filter((b) => b.value.tool === 'runs_read' && b.value.select === 'list').map((b) => b.value.args.status);
  assert.ok(statuses.includes('open') && statuses.includes('paused'), 'list blocks for open and paused: ' + statuses);
  const dec = blocks.find((b) => b.value.tool === 'decisions_read' && b.value.select === 'list' && b.value.args.rootId);
  assert.ok(dec && dec.value.args.rootId, 'decisions read is root-wide (rootId)');
  assert.equal(dec.value.args.runId, undefined, 'decisions read is not per run');
});

test('S12 O4: dashboard content', () => {
  has(SKILL, 'blockType');
  has(SKILL, 'blockers[]');
  has(SKILL, 'decisions');
  has(SKILL, 'status filter');
  has(SKILL, 'resumable');
  has(SKILL, 'pauseReason');
  has(SKILL, 'needs resume');
});

test('S12 O5: decision answering', () => {
  for (const s of ['answer', 'withdraw', 'decide', 'runs_write']) has(SKILL, s);
});

test('S12 O6: coordinator tier probe', () => {
  for (const s of ['Workflow', 'claude -p', 'ListAgents']) has(SKILL, s);
  assert.match(SKILL, /tier/i);
  assert.match(SKILL, /^\|\s*4\s*\|/m);
  for (const n of [1, 2, 3]) assert.match(SKILL, new RegExp('^\\|\\s*' + n + '\\s*\\|', 'm'), 'tier table row ' + n);
});

test('S12 O7: tool budget statement', () => {
  assert.match(SKILL, /tool budget/i);
  for (const s of ['runs_read', 'runs_write', 'report', 'items_read', 'deps_read', 'Agent', 'SendMessage', 'ListAgents', 'Skill', 'PushNotification', 'run_in_background']) has(SKILL, s);
});

test('S12 O8: server-profile note', () => {
  has(SKILL, '/mcp/director');
  has(SKILL, 'MCP_TOOL_PROFILE=director');
});

test('S12 O9: marker, off, altitude rule', () => {
  for (const s of ['marker', '/task-orchestrator:director off', 'Director altitude rule:']) has(SKILL, s);
});

test('S12 O10: no retired 3.x tool names; ASCII only', () => {
  for (const name of RETIRED_3X_TOOLS.filter((n) => n !== 'complete_tree')) {
    assert.equal(new RegExp('(?<![A-Za-z0-9_])' + name + '(?![A-Za-z0-9_])').test(SKILL), false, 'retired name present: ' + name);
  }
  assert.equal(/[^\x00-\x7F]/.test(SKILL), false, 'non-ASCII byte in skill');
});

test('S12 O11: guard-coverage says why PowerShell and Monitor are denied', () => {
  const row = COVERAGE.split(/\r?\n/).find((l) => l.startsWith('| `PowerShell`, `Monitor`'));
  assert.ok(row && row.includes('shell command'), 'PowerShell/Monitor row with its reason missing');
});

// Op rows, host row and Bash row of guard-coverage.md derive from the guard's constants.
const ticks = (s) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const rowCells = (prefix) => {
  const row = COVERAGE.split(/\r?\n/).find((l) => l.startsWith(prefix));
  assert.ok(row, 'guard-coverage row missing: ' + prefix);
  return row.split('|').map((c) => c.trim()).filter(Boolean);
};
test('S12 T2: guard-coverage op rows equal the guard constants; host and Bash rows list every allowed entry', () => {
  assert.deepEqual([...new Set(ticks(rowCells('| `runs_write` |')[1]))].sort(), [...DIRECTOR_RUNS_WRITE_OPS].sort());
  assert.deepEqual([...new Set(ticks(rowCells('| `decisions_write` |')[1]))].sort(), [...DIRECTOR_DECISIONS_WRITE_OPS].sort());
  const host = new Set(ticks(rowCells('| Host MCP tools')[1]));
  for (const t of DIRECTOR_HOST_MCP_ALLOW) assert.ok(host.has(t), 'host row lacks ' + t);
  const bash = new Set(ticks(rowCells('| `Bash` |')[1]));
  for (const c of DIRECTOR_BASH_ALLOW) assert.ok(bash.has(c), 'Bash row lacks ' + c);
});

test('S12 O12: guard-coverage reference exists, is ASCII, holds the moved text, and SKILL links it', () => {
  const REF = rd('../../skills/director/references/guard-coverage.md');
  assert.equal(/[^\x00-\x7F]/.test(REF), false, 'non-ASCII byte in guard-coverage.md');
  const flat = (t) => t.replace(/\s+/g, ' ');
  const R = flat(REF);
  for (const s of [
    'in a skill-entered session it denies the file and shell tools, foreground `Agent`, `Bash` outside its allow-list, the `config` tool (every op, `push`, `rollback` and `reset` included), the reads that return note or document bodies',
    'and every Task Orchestrator write that drives work: `advance`, `items_write`, `notes_write`, `deps_write`, `docs_write`',
    '`Skill` is never denied: loading a skill only adds instructions, and each tool the skill calls is checked on its own call. Only the hardened entry enforces the whole budget, through its tool list.',
    'The limit: the guard recognises the orchestration connection by `task-orchestrator` in its server key',
    'a server registered under a key without that word is treated as a host server and denied outright under the marker',
    'a server whose key contains `task-orchestrator` is treated as the Task Orchestrator server, so only its listed reads are guarded.',
  ]) assert.ok(R.includes(s), 'guard-coverage.md lost moved text: ' + s);
  has(SKILL, 'references/guard-coverage.md');
});

// ---- S13 ----
test('S13 T1: agent file frontmatter; tools are the catalog director tools plus the host tools', () => {
  const fm = frontmatter(AGENT);
  assert.match(fm, /^name:\s*director\s*$/m);
  assert.match(fm, /^model:\s*inherit\s*$/m);
  const line = fm.split('\n').find((l) => l.startsWith('tools:'));
  assert.ok(line, 'tools line');
  const tools = line.slice('tools:'.length).split(',').map((t) => t.trim());
  const catalogTools = Object.entries(CATALOG.tools).filter(([, t]) => t.profiles.includes('director')).map(([n]) => 'mcp__mcp-task-orchestrator-director__' + n);
  assert.ok(catalogTools.length > 0, 'catalog lists director tools');
  const expected = [...catalogTools, 'Agent', 'Skill', 'SendMessage', 'ListAgents', 'PushNotification'];
  assert.deepEqual([...tools].sort(), expected.sort());
  for (const t of ['Read', 'Edit', 'Write', 'Bash', 'NotebookEdit', 'Glob', 'Grep', 'WebFetch']) assert.ok(!tools.includes(t), 'tools must not include: ' + t);
});

test('S13: agent body invokes the skill', () => {
  has(AGENT, 'task-orchestrator:director');
});

// T3: the agent body restates nothing the skill says (no 10-word run in common).
const words = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const WINDOW = 10;
function sharedWindow(a, b) {
  const bj = ' ' + b.join(' ') + ' ';
  for (let i = 0; i + WINDOW <= a.length; i++) {
    const w = a.slice(i, i + WINDOW).join(' ');
    if (bj.includes(' ' + w + ' ')) return w;
  }
  return null;
}
test('S13 T3: no 10-word window of the agent body occurs in SKILL.md, and the oracle can fail', () => {
  const skillWords = words(SKILL);
  assert.ok(sharedWindow(skillWords.slice(200, 400), skillWords), 'self-check: a window of SKILL.md is found in SKILL.md');
  const body = AGENT.slice(AGENT.indexOf('\n---', 3) + 4);
  assert.ok(words(body).length >= 20, 'agent body has at least 20 words, so an empty body cannot pass');
  const hit = sharedWindow(words(body), skillWords);
  assert.equal(hit, null, 'agent body repeats SKILL.md: ' + hit);
});

// ---- S14 ----
test('S14: README Mode gating rows for both scripts', () => {
  assert.ok(README.includes('## Mode gating'), 'Mode gating heading');
  const rows = README.split(/\r?\n/);
  for (const s of ['director-guard.mjs', 'director-context.mjs']) {
    assert.ok(rows.some((l) => l.startsWith('| `' + s + '`')), 'README row: ' + s);
  }
});

test('S14: CHANGELOG [4.0.0] ### Plugin has a director bullet', () => {
  const lines = CHANGELOG.split(/\r?\n/);
  const u = lines.findIndex((l) => l.startsWith('## [4.0.0]'));
  assert.ok(u >= 0, '4.0.0 heading');
  let end = lines.findIndex((l, i) => i > u && l.startsWith('## ['));
  if (end < 0) end = lines.length;
  const sec = lines.slice(u, end);
  const p = sec.findIndex((l) => l.trim() === '### Plugin');
  assert.ok(p >= 0, 'Plugin subsection in 4.0.0');
  let pend = sec.findIndex((l, i) => i > p && l.startsWith('### '));
  if (pend < 0) pend = sec.length;
  const bullets = sec.slice(p + 1, pend).filter((l) => l.startsWith('- ') && l.toLowerCase().includes('director'));
  assert.ok(bullets.length >= 1, 'director bullet under 4.0.0 Plugin');
});

test('S14: integration guide has a director skill row', () => {
  const lines = GUIDE.split(/\r?\n/);
  assert.ok(lines.some((l) => l.startsWith('|') && l.includes('/task-orchestrator:director')), 'User Skills row for director');
});

// ---- d8edfe04: director-mode preambles, adopted 4.0 capabilities, reference-doc drift (doc needles) ----
const SK = (name) => rd('../../skills/' + name + '/SKILL.md');
const APIREF = rd('../../../../current/docs/api-reference.md');
const NOT_IN_DIRECTOR = 'A background agent dispatched by a director is not in director mode: it runs the steps below.';

/** The `## Director mode` section (heading to the next `## `), or fails naming the skill. */
function directorSection(name, text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === '## Director mode');
  assert.ok(at >= 0, name + ': missing "## Director mode" heading');
  let end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  if (end < 0) end = lines.length;
  const firstStep = lines.findIndex((l) => /^## Step/.test(l));
  assert.ok(firstStep < 0 || at < firstStep, name + ': Director mode heading must precede the first Step heading');
  return lines.slice(at, end).join('\n');
}

test('d8edfe04: the six user-invocable skills carry a Director mode section before their steps', () => {
  for (const name of ['create-item', 'status-progression', 'dependency-manager', 'manage-schemas', 'work-summary', 'batch-complete']) {
    const sec = directorSection(name, SK(name));
    assert.ok(sec.includes('run_in_background: true'), name + ': section missing run_in_background: true');
    assert.ok(sec.includes(NOT_IN_DIRECTOR), name + ': section missing the not-in-director-mode sentence');
  }
});

test('d8edfe04: orchestrate and schema-workflow name Director mode, orchestrate outside its generated tier block', () => {
  const orch = SK('orchestrate');
  const begin = orch.indexOf('<!-- BEGIN GENERATED:tier-classification');
  const endMarker = '<!-- END GENERATED:tier-classification -->';
  const end = orch.indexOf(endMarker);
  assert.ok(begin >= 0 && end > begin, 'orchestrate: generated tier markers');
  const outside = orch.slice(0, begin) + orch.slice(end + endMarker.length);
  assert.ok(outside.includes('Director mode'), 'orchestrate: Director mode text outside the generated block');
  assert.ok(!orch.slice(begin, end).includes('Director mode'), 'orchestrate: Director mode text inside the generated block');
  assert.ok(SK('schema-workflow').includes('Director mode'), 'schema-workflow: missing Director mode');
});

test('d8edfe04: work-summary director reads carry the director profile and validate', () => {
  const blocks = parseToCallBlocks(SK('work-summary'));
  const wanted = [
    (b) => b.value.tool === 'report' && b.value.select === 'rollup',
    (b) => b.value.tool === 'report' && b.value.select === 'gates',
    (b) => b.value.tool === 'runs_read' && b.value.select === 'decisions',
  ];
  for (const [i, pick] of wanted.entries()) {
    const b = blocks.find((x) => x.value && pick(x));
    assert.ok(b, 'work-summary: missing director read #' + i);
    assert.equal(b.value.profile, 'director', 'work-summary: block at line ' + b.line + ' profile');
    assert.deepEqual(checkToCall(b.value, CATALOG), [], 'work-summary: block at line ' + b.line + ' catalog check');
  }
});

test('d8edfe04: create-item writes queue notes in create_tree notes[] and manage-schemas has ROLLBACK ordering', () => {
  const ci = parseToCallBlocks(SK('create-item'));
  const tree = ci.filter((b) => b.value && b.value.tool === 'items_write' && b.value.op === 'create_tree');
  assert.ok(tree.some((b) => Array.isArray(b.value.args.notes) && b.value.args.notes.length > 0), 'create-item: create_tree with notes[]');
  for (const b of ci) assert.deepEqual(b.error === undefined ? checkToCall(b.value, CATALOG) : [b.error], [], 'create-item: block at line ' + b.line);
  const ms = SK('manage-schemas');
  has(ms, '### ROLLBACK');
  assert.ok(ms.indexOf('"op": "rollback"') > 0, 'manage-schemas: rollback call');
  assert.ok(ms.indexOf('"op": "rollback"') < ms.indexOf('THEN write the local config file'), 'manage-schemas: rollback must precede the file write');
});

test('d8edfe04: api-reference prose names seat_forbidden, all frontier reasons and the per-root runs rows', () => {
  const at = APIREF.indexOf('#### `complete_tree`');
  assert.ok(at >= 0, 'complete_tree heading');
  const sec = APIREF.slice(at, at + 6000);
  has(sec, 'seat_forbidden');
  const f = APIREF.indexOf('**Frontier** (`frontier{runId}`)');
  assert.ok(f >= 0, 'frontier paragraph');
  const fr = APIREF.slice(f, f + 3500);
  has(fr, 'awaiting_decision');
  has(fr, '`resource`');
  assert.ok(/^\| `runs` \| Yes \|/m.test(APIREF), 'per-root table row: runs');
  assert.ok(/^\| `decision_classes` \| Yes \|/m.test(APIREF), 'per-root table row: decision_classes');
});

// ---- 72c42285: the decision loop ----
const GLOSSARY = rd('../../../../GLOSSARY.md');
const LIST_ANCHOR = 'Escalate when any of these holds:';

function bulletsAfter(text, anchorLine) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === anchorLine || l.startsWith(anchorLine));
  assert.ok(at >= 0, 'anchor missing: ' + anchorLine);
  const out = [];
  for (let i = at + 1; i < lines.length; i++) {
    if (lines[i].trim() === '' && out.length === 0) continue;
    if (!lines[i].startsWith('- ')) break;
    out.push(lines[i]);
  }
  return out;
}
const glossaryBullets = () => {
  const at = GLOSSARY.indexOf('### Escalation');
  assert.ok(at >= 0, 'glossary Escalation entry');
  const next = GLOSSARY.indexOf('\n### ', at + 5);
  return bulletsAfter(GLOSSARY.slice(at, next < 0 ? undefined : next), 'Handing a decision to the user');
};

test('72c42285 E1: the skill escalation list has as many bullets as the glossary entry, and a short fixture differs', () => {
  const skill = bulletsAfter(SKILL, LIST_ANCHOR);
  const gloss = glossaryBullets();
  assert.equal(skill.length, 6, 'skill bullets');
  assert.equal(gloss.length, skill.length, 'glossary bullets equal skill bullets');
  const fixture = SKILL.replace(skill[5] + '\n', '');
  assert.notEqual(bulletsAfter(fixture, LIST_ANCHOR).length, gloss.length, 'a 5-bullet fixture must differ');
});

test('72c42285 E2: each glossary escalation bullet and its skill bullet carry the same key term, in order', () => {
  const terms = ['human-only', 'recommended option', 'earlier ruling', 'overdue', 'risk appetite', 'only the user can take'];
  const skill = bulletsAfter(SKILL, LIST_ANCHOR);
  const gloss = glossaryBullets();
  terms.forEach((t, i) => {
    assert.ok(gloss[i] && gloss[i].toLowerCase().includes(t), 'glossary bullet ' + (i + 1) + ': ' + t);
    assert.ok(skill[i] && skill[i].toLowerCase().includes(t), 'skill bullet ' + (i + 1) + ': ' + t);
  });
});

test('72c42285 E3: the skill reads autonomy from data.classes', () => {
  has(SKILL, 'data.classes');
  has(SKILL, 'autonomy');
});

test('72c42285 E4: no ask-first wording; research dispatch names the research class and run_in_background', () => {
  assert.ok(!SKILL.includes('which decision to take'), 'ask-which-decision sentence is gone');
  assert.ok(!SKILL.includes("on the user's behalf"), 'never-answer sentence is gone');
  const at = SKILL.indexOf('## Answering a decision');
  const end = SKILL.indexOf('## After the answer');
  const sec = SKILL.slice(at, end);
  has(sec, '`research` class');
  has(sec, 'run_in_background');
  has(sec, 'decidedBy');
});

test('72c42285 E5: an escalate block and a run-scoped pending-decisions read exist and validate', () => {
  const blocks = parseToCallBlocks(SKILL);
  const esc = blocks.find((b) => b.value && b.value.tool === 'decisions_write' && b.value.op === 'escalate');
  assert.ok(esc, 'decisions_write escalate block');
  assert.ok(esc.value.args.decisionId && esc.value.args.reason, 'escalate carries decisionId and reason');
  assert.deepEqual(checkToCall(esc.value, CATALOG), [], 'escalate catalog check');
  const rd2 = blocks.find((b) => b.value && b.value.tool === 'decisions_read' && b.value.args && b.value.args.runId);
  assert.ok(rd2, 'decisions_read list with runId');
  assert.deepEqual(rd2.value.args.status, ['open', 'acknowledged']);
  const waking = SKILL.indexOf('## Waking up');
  assert.ok(SKILL.indexOf('"runId": "5e6f7a8b", "status"') > waking, 'the run-scoped read sits under Waking up');
  assert.ok(!SKILL.includes('(Dashboard step 3)'), 'the Dashboard step 3 pointer is replaced');
});

const flat = (t) => t.replace(/\s+/g, ' ');
const TIERS = rd('../../skills/director/references/coordinator-tiers.md');

// The launch-gate split (decision D4): exactly `approve launch` is approved by the director, `allow rules missing`
// and any other `needs:` text go to the user. Each check reads one clause of the flattened text; a mutated copy
// of the real text must fail it.
const gateChecks = {
  'Waking up: exactly approve launch is approved by the director': (sk) => /exactly `approve launch`[^.]*you approve yourself/.test(flat(sk)),
  'Waking up: allow rules missing or any other needs text goes to the user': (sk) => /`allow rules missing`, or any other `needs:` text, the user decides/.test(flat(sk)),
  'Waking up: allow rules missing is not approved by the director': (sk) => !/`allow rules missing`[^.]*approve yourself/.test(flat(sk)),
  'tier 2 step 2: the director approves exactly approve launch itself': (_, t) => /exactly `needs: approve launch`[^]*?the director approves it itself/.test(flat(t)),
  'tier 2 step 2: anything else is shown to the user': (_, t) => /the `needs:` text is anything else, the director shows the user/.test(flat(t)),
  'launch gate: exactly approve launch is approved by the director': (_, t) => /is exactly `approve launch`, the director `SendMessage`s the orchestrator `approved` itself/.test(flat(t)),
  'launch gate: any other needs text gets the user answer first': (_, t) => /any other text that is not `nothing`, the director gets the user's answer/.test(flat(t)),
};

test('72c42285 D4: the launch gate approves exactly `approve launch` and sends every other need to the user', () => {
  for (const [name, check] of Object.entries(gateChecks)) assert.ok(check(SKILL, TIERS), 'gate clause missing: ' + name);
  // The oracle can fail: each mutation of the real text breaks the clause it targets.
  const mutations = [
    ['Waking up: allow rules missing or any other needs text goes to the user', SKILL.replace('any other `needs:` text, the user decides', 'any other `needs:` text, you approve yourself'), TIERS],
    ['Waking up: allow rules missing is not approved by the director', SKILL.replace('any other `needs:` text, the user decides', 'any other `needs:` text, you approve yourself'), TIERS],
    ['Waking up: exactly approve launch is approved by the director', SKILL.replace('you approve yourself', 'the user decides'), TIERS],
    ['tier 2 step 2: anything else is shown to the user', SKILL, TIERS.replace('the `needs:` text is anything else, the', 'the `needs:` text is anything else, the user is skipped and the')],
    ['launch gate: any other needs text gets the user answer first', SKILL, TIERS.replace("the director gets the user's answer", 'the director approves')],
  ];
  for (const [name, sk, t] of mutations) assert.ok(!gateChecks[name](sk, t), 'a mutated text must fail: ' + name);
});

test('72c42285 B1: a closed run is archived at any tier and its follow-through goes to a background Agent', () => {
  const waking = flat(SKILL.slice(SKILL.indexOf('## Waking up'), SKILL.indexOf('## Hardened entry')));
  assert.ok(/on a `closed` report the run's orchestrator is finished/.test(waking), 'closed report ends the orchestrator');
  assert.ok(/`archive_session` with that session id whenever the tool is in your tool list, whatever the probed tier/.test(waking), 'archive_session at any tier');
  assert.ok(!/archive_session[^.]*\(tier 1\)/.test(waking), 'no tier-1 qualifier on archiving');
  assert.ok(/A closed run has none: send it straight to one background `Agent`[^.]*never to the finished session/.test(waking), 'closed run: background Agent, never the finished session');
});

test('72c42285 B2: every Agent dispatch the director skill directs names model and effort', () => {
  const text = flat(SKILL);
  const mentions = [...text.matchAll(/explicit `model`(?! and `effort`)/g)];
  assert.equal(mentions.length, 0, 'an explicit `model` without `effort` remains');
  assert.ok(text.includes('with an explicit `model` and `effort`. A foreground dispatch'), 'altitude rule line');
  assert.ok(text.includes('with `model` and `effort` set |'), 'tool budget row');
  for (const s of ['to resume the item', 'run `claude --version`', 'dispatch one background agent (explicit `model` and `effort`).', 'background agent it names (explicit `model` and `effort`)']) {
    const at = text.indexOf(s);
    assert.ok(at >= 0, 'dispatch wording missing: ' + s);
    assert.ok(text.slice(Math.max(0, at - 120), at + s.length + 20).includes('`effort`'), 'effort missing near: ' + s);
  }
  assert.ok(flat(TIERS).includes('`model` and `effort` set, `description`'), 'tier 2 step 1 names effort');
  for (const s of ['background `Agent` (`model` and `effort` set), or `SendMessage`', 'agent (`model` and `effort` set) reads the notes']) assert.ok(text.includes(s), 'effort wording missing: ' + s);
  for (const s of ['dispatch it as one background agent (explicit `model` and `effort`)', 'the background `Agent` (explicit `model` and `effort`)']) assert.ok(flat(TIERS).includes(s), 'coordinator-tiers effort wording missing: ' + s);
});

test('72c42285 O1: PushNotification is sent only when a Decision waiting directive names the ids', () => {
  const text = flat(SKILL);
  assert.ok(/Send `PushNotification` only when a `Decision waiting:` directive names the ids, once for those ids, never on your own initiative/.test(text), 'push line');
  assert.ok(!/means call `PushNotification`/.test(text), 'the old call-on-directive wording is gone');
});

test('72c42285 O5: the answer example links an item id that is not the decision id', () => {
  const blocks = parseToCallBlocks(SKILL);
  const ans = blocks.find((b) => b.value && b.value.tool === 'decisions_write' && b.value.op === 'answer');
  assert.ok(ans, 'decisions_write answer block');
  const ref = ans.value.args.links[0].ref;
  const itemId = (ref.match(/^item:([0-9a-f]+)#/) || [])[1];
  assert.ok(itemId, 'link ref is item:<id>#<key>: ' + ref);
  assert.notEqual(itemId, ans.value.args.decisionId.slice(0, 8), 'item id differs from the decision id');
});

test('a8c712d5: the director Dashboard scopes its reads to the active project and names the source', () => {
  const blocks = parseToCallBlocks(SKILL).filter((b) => b.value);
  const pick = (tool, select, extra = () => true) => blocks.filter((b) => b.value.tool === tool && b.value.select === select && extra(b.value));
  const lists = pick('runs_read', 'list');
  assert.ok(lists.length >= 2, 'runs_read list blocks: ' + lists.length);
  for (const b of lists) assert.equal(b.value.args.rootId, '<rootId>', 'runs_read list at line ' + b.line + ' carries rootId');
  const dec = pick('decisions_read', 'list', (v) => !v.args.runId && !v.args.decisionIds);
  assert.ok(dec.length >= 1, 'decisions_read list (board)');
  for (const b of dec) assert.equal(b.value.args.rootId, '<rootId>', 'decisions_read list at line ' + b.line);
  const blocked = pick('items_read', 'blocked');
  assert.ok(blocked.length >= 1 && blocked.every((b) => b.value.args.ancestorId === '<rootId>'), 'items_read blocked ancestorId');
  const overview = pick('items_read', 'overview');
  assert.ok(overview.length >= 1 && overview.every((b) => b.value.args.anchorId === '<rootId>'), 'items_read overview anchorId');
  assert.ok(!SKILL.includes('0a1b2c3d'), 'no literal sample root id');
  for (const b of [...lists, ...dec, ...blocked, ...overview]) assert.deepEqual(checkToCall(b.value, CATALOG), [], 'catalog check at line ' + b.line);
  has(SKILL, 'Active project:');
  has(SKILL, 'whole database');
});

test('a8c712d5: work-summary uses the Active project line before running unscoped', () => {
  const ws = SK('work-summary');
  has(ws, 'use the `Active project:` line of the context for the rootId; run unscoped only without one');
  assert.ok(!ws.includes('with no session rootId run unscoped'), 'work-summary: unscoped fallback not conditioned on the line');
});
