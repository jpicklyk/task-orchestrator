// Tests for work-summary as the board skill and the director Dashboard that renders it (item 19a2350f, WB1-WB9).
// Oracles: the item's acceptance criteria and plan, the tool catalog, and the attention kinds' wire order from the
// feature's breakdown. Assertion messages name the missing item, never echo file content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseToCallBlocks, checkToCall } from '../../scripts/lib/contract-checks.mjs';

const rd = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8').replace(/\r\n/g, '\n');
const WS = rd('../../skills/work-summary/SKILL.md');
const DIR = rd('../../skills/director/SKILL.md');
const CATALOG = JSON.parse(rd('../lib/tool-catalog.json'));

/** Body of one `##` / `###` section: heading to the next heading of the same or a higher level. */
function section(text, heading) {
  const level = heading.indexOf(' ');
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l === heading || l.startsWith(heading + ' '));
  assert.ok(at >= 0, 'missing section: ' + heading);
  const stop = new RegExp('^#{1,' + level + '} ');
  let end = lines.findIndex((l, i) => i > at && stop.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(at + 1, end).join('\n');
}

/** The valid to-call values of a text; each one must pass the catalog check. */
function calls(text) {
  return parseToCallBlocks(text).map((b) => {
    assert.equal(b.error, undefined, 'to-call parse error at line ' + b.line);
    assert.deepEqual(checkToCall(b.value, CATALOG), [], 'catalog check at line ' + b.line);
    return b.value;
  });
}

const nameOf = (c) => c.tool + ' ' + (c.select ?? c.op);
const only = (list, name) => list.filter((c) => nameOf(c) === name);
const flat = (t) => t.replace(/\s+/g, ' ');
const has = (text, needle) => assert.ok(flat(text).includes(needle), 'missing: ' + needle);
const frontmatterLine = (text, key) => {
  const line = text.split('\n').find((l) => l.startsWith(key + ':'));
  assert.ok(line, 'frontmatter ' + key);
  return line.slice(key.length + 1).trim().replace(/^"|"$/g, '');
};

const KINDS = [
  'decision_unrouted', 'decision_waiting_user', 'decision_waiting_director', 'decision_overdue', 'resumable',
  'run_paused', 'orchestrator_silent', 'seat_silent', 'blocked_manual', 'blocked_resource',
];

test('WB1: work-summary keeps its triggers, adds the board triggers and never enters director mode', () => {
  const desc = frontmatterLine(WS, 'description');
  for (const t of [
    'project status', "what's active", 'show me the dashboard', 'work summary', 'what should I work on', 'project health',
    "what's blocked", 'where did I leave off', 'show items', "what's in the backlog", 'overview',
    'show the board', 'what needs me', 'what is waiting on me', 'hand these to the director',
  ]) assert.ok(desc.includes(t), 'trigger: ' + t);
  assert.ok(desc.includes('never enters director mode'), 'director-mode disambiguation');
  assert.ok(desc.length <= 1024, 'description is ' + desc.length + ' characters');
  assert.ok(frontmatterLine(WS, 'argument-hint').includes('board'), 'argument-hint names board');
  const dir = frontmatterLine(DIR, 'description');
  assert.ok(dir.includes('without entering director mode, use work-summary'), 'director points at work-summary');
  assert.ok(dir.length <= 1024, 'director description is ' + dir.length + ' characters');
});

test('WB2: the one layout is ## Board, after the knowledge view, with one report board read and no profile', () => {
  const headings = WS.split('\n').filter((l) => l.startsWith('## '));
  assert.equal(headings[headings.indexOf('## Lifecycle-free root') + 1], '## Board');
  const board = only(calls(WS), 'report board');
  assert.equal(board.length, 1, 'report board blocks: ' + board.length);
  assert.equal(only(calls(section(WS, '## Board')), 'report board').length, 1, 'the read sits under ## Board');
  assert.equal(board[0].profile, undefined);
  assert.deepEqual(board[0].args, { rootId: '<rootId>' });
  has(section(WS, '## Board'), 'already in context is rendered, not read again');
  for (const f of ['orchestratorSilent', 'silentSeats', 'inFlight', 'decisionsOpen', 'pauseReason', 'byReason']) {
    has(section(WS, '## Board'), f);
  }
});

test('WB2: the lean Runs section renders the board and makes no run, rollup or decision-list read of its own', () => {
  const runs = section(WS, '### Runs');
  assert.equal(parseToCallBlocks(runs).length, 0, 'the Runs section holds no call of its own');
  has(runs, '(#board)');
  for (const kind of ['resumable', 'blocked_manual', 'blocked_resource']) has(runs, kind);
  const all = calls(WS);
  for (const name of ['runs_read list', 'runs_read decisions', 'report rollup']) {
    assert.equal(only(all, name).length, 0, 'work-summary still calls ' + name);
  }
});

test('WB3: the attention table holds the ten kinds in wire order', () => {
  const rows = section(WS, '## Board').split('\n')
    .map((l) => (l.match(/^\| `([a-z_]+)` \|/) || [])[1])
    .filter(Boolean);
  assert.deepEqual(rows, KINDS);
});

test('WB4: the hand-off is decisions_write delegate and names each refusal', () => {
  const board = section(WS, '## Board');
  const delegate = only(calls(board), 'decisions_write delegate');
  assert.equal(delegate.length, 1, 'one delegate block');
  assert.equal(delegate[0].profile, undefined);
  assert.match(delegate[0].args.decisionId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  for (const s of ['`invalid_request`', '`forbidden`', '`decision_closed`', '`decision_unrouted`', 'unchanged', 'human-only']) has(board, s);
  assert.match(board, /`forbidden` with `required` `human`[^\n]*human-only/, 'an agent is refused a human-only hand-off as forbidden');
  assert.ok(only(calls(board), 'decisions_read list').every((c) => c.args.decisionIds), 'a question is read by id only');
});

test('WB5: the director-mode action is the director skill Answering section', () => {
  has(section(WS, '## Board'), '(../director/SKILL.md#answering-a-decision)');
  assert.ok(DIR.split('\n').includes('## Answering a decision'), 'the linked heading exists');
});

test('WB6: the only director-profile calls left in work-summary are gates and notes', () => {
  const director = calls(WS).filter((c) => c.profile === 'director').map(nameOf).sort();
  assert.deepEqual(director, ['report gates', 'report notes']);
});

test('WB7: the knowledge view reads recent, new, untouched, pages and shelves, all served to a knowledge session', () => {
  const body = section(WS, '## Lifecycle-free root');
  const all = calls(body);
  for (const c of all) {
    assert.equal(c.profile, undefined, nameOf(c) + ' carries no profile');
    assert.ok(CATALOG.tools[c.tool].entries[c.select ?? c.op].profiles.includes('knowledge'), nameOf(c) + ' is knowledge-served');
  }
  const lists = only(all, 'items_read list').map((c) => c.args);
  const recent = lists.find((a) => a.sort === 'modifiedAt' && a.order === 'desc');
  assert.ok(recent && recent.limit === 11, 'recent: modifiedAt desc, limit 11');
  const fresh = lists.find((a) => a.createdAfter);
  assert.ok(fresh && fresh.sort === 'createdAt' && fresh.order === 'asc' && fresh.limit === 1, 'new in 7 days');
  const untouched = lists.find((a) => a.modifiedBefore);
  assert.ok(untouched && untouched.sort === 'modifiedAt' && untouched.order === 'asc' && untouched.limit === 11, 'untouched');
  assert.ok(lists.every((a) => a.ancestorId === '<rootId>'), 'every list is under the root');
  assert.ok(only(all, 'docs_read list').some((c) => c.args.kind === 'page'), 'pages');
  assert.ok(only(all, 'items_read overview').some((c) => c.args.anchorId === '<rootId>'), 'shelves');
  for (const s of ['7 days', '30', 'zero entries', 'one line naming the root', '`page.total` is 1']) has(body, s);
});

test('WB8: the director Dashboard is one board read, rendered per work-summary, then reads by id', () => {
  const dash = section(DIR, '## Dashboard');
  const all = calls(dash);
  const board = only(all, 'report board');
  assert.equal(board.length, 1, 'report board blocks: ' + board.length);
  assert.equal(board[0].profile, 'director');
  assert.deepEqual(board[0].args, { rootId: '<rootId>' });
  const decisions = only(all, 'decisions_read list');
  assert.equal(decisions.length, 1, 'one decision read');
  assert.ok(Array.isArray(decisions[0].args.decisionIds), 'read by decisionIds');
  assert.equal(decisions[0].args.includeContext, true);
  assert.equal(only(all, 'runs_read get').length, 1, 'runs_read get for a silent orchestrator');
  for (const s of [
    'decision_unrouted', 'decision_waiting_director', 'decision_waiting_user', 'orchestratorSilent', 'silentSeats',
    '`Skill` `task-orchestrator:work-summary` with `board`', 'coord idle, seats live', 'coord idle (Method A)',
    'COORD STALLED', 'Orchestrator placement',
  ]) has(dash, s);
  for (const name of ['runs_read list', 'items_read overview']) {
    assert.equal(only(calls(DIR), name).length, 0, 'director still calls ' + name);
  }
});

test('WB9: Step 0 has a board mode row that renders only the Board section', () => {
  const row = section(WS, '## Step 0').split('\n').find((l) => l.startsWith('|') && l.includes('`board`'));
  assert.ok(row, 'board row');
  assert.ok(row.includes('**Board**') && row.includes('(#board)'), 'row selects the Board mode and section');
  assert.ok(row.includes('show the board'), 'a board trigger selects it');
});
