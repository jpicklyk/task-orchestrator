// The accept skill, the conditional grant offered by post-plan and the documents that describe them. These are text
// pins: the skill is instructions, so what can regress is a sentence or a call block going missing. Node 22, node:test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseToCallBlocks } from '../lib/contract-checks.mjs';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const skill = () => read('../../skills/accept/SKILL.md');
const postPlan = () => read('../../skills/post-plan-workflow/SKILL.md');

/** The text from `heading` to the next heading of the same or a higher level. */
function section(text, heading) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l === heading);
  assert.ok(at >= 0, `missing heading "${heading}"`);
  const level = heading.indexOf(' ');
  let end = lines.findIndex((l, i) => i > at && /^#+ /.test(l) && l.indexOf(' ') <= level);
  if (end < 0) end = lines.length;
  return lines.slice(at, end).join('\n');
}

const calls = (text, tool, op) => parseToCallBlocks(text).map((b) => b.value).filter((v) => v && v.tool === tool && v.op === op);
const raises = (text) => calls(text, 'decisions_write', 'raise');
const answers = (text) => calls(text, 'decisions_write', 'answer');
const acceptRaise = (text) => raises(text).find((c) => c.args.dedupeKey.includes(':orchestrator:accept-'));

test('AS1: accept is a user-invocable entry skill that takes a yes or a send-back through the fix cycle', () => {
  const text = skill();
  const front = text.slice(0, text.indexOf('\n---', 3));
  assert.match(front, /^name: accept$/m);
  assert.doesNotMatch(front, /^user-invocable: false$/m);
  assert.ok(section(read('../../skills/README.md'), '## Entry skills').includes('- `accept`'), 'README Entry skills lists accept');
  for (const needle of ['send-back', 'fix-cycle-rulings', 'A<n>', '--cause carry-in']) assert.ok(text.includes(needle), needle);
});

test('AS2: the acceptance raise carries the claims, blocks nothing and takes a new key per pass', () => {
  const text = skill();
  const raise = acceptRaise(text);
  assert.ok(raise, 'a raise block keyed :orchestrator:accept-');
  const { args } = raise;
  assert.equal(args.block, false);
  assert.ok(args.links.some((l) => l.kind === 'commit'), 'a commit link');
  const lines = args.context.split('\n');
  assert.ok(lines.some((l) => /^Verify: .+/.test(l)), 'a Verify: line');
  assert.ok(lines.some((l) => /^Findings: .+/.test(l)), 'a Findings: line');
  assert.ok(args.context.length <= 1000);
  assert.ok(/new dedupe key (on|per) every pass/i.test(text), 'a new dedupe key per pass');
});

test('AS3: a type with no review phase says so, the build check precedes a conditional answer, the answer is the director profile', () => {
  const text = skill();
  assert.ok(text.includes('Findings: no review phase'));
  const build = text.indexOf('**Build.**');
  const conditional = text.indexOf('first conditional option');
  assert.ok(build >= 0 && conditional > build, 'the build line comes before the conditional answer');
  const blocks = answers(text);
  assert.ok(blocks.length >= 1);
  for (const call of blocks) {
    assert.equal(call.profile, 'director');
    assert.equal(call.args.decidedBy, 'user');
  }
});

test('AS4: post-plan offers the grant once, only the user\'s own words make one', () => {
  const text = postPlan();
  for (const needle of ['conditionalOptions', 'human-only', 'yes, and accept on green', 'own words', 'accept/SKILL.md', 'decisions_read', 'data.classes']) {
    assert.ok(text.includes(needle), needle);
  }
  assert.match(text, /plain yes[^.]*grants nothing/);
  const own = skill();
  assert.ok(own.includes('## Record a grant'));
  assert.ok(raises(own).some((c) => c.args.dedupeKey.includes(':orchestrator:grant-') && c.args.block === false), 'a grant raise block');
  assert.ok(own.includes('Never answer a conditional option without a grant'));
});

test('AS5: an open run is reached through its token file or its orchestrator, and no answer carries a token', () => {
  const text = skill();
  for (const needle of ['tokens/coordinator.token', 'runs_read', 'hand those steps to the run\'s orchestrator']) {
    assert.ok(text.includes(needle), needle);
  }
  for (const call of answers(text)) assert.ok(!('seatToken' in call) && !('seatToken' in call.args), 'answer is token-less');
});

test('AS6: a yes flows into Ship by the kind of item', () => {
  const after = section(skill(), '## Step 5 - Hand to Ship');
  for (const needle of ['`ship`', '"items"', 'ship-record', 'trigger']) assert.ok(after.includes(needle), needle);
  assert.ok(calls(after, 'advance', 'transition').some((c) => c.args.trigger === 'start'), 'a start for an item outside a run');
});

test('AS7: the glossary names the conditional grant and what ships acceptance', () => {
  const text = read('../../../../GLOSSARY.md');
  assert.ok(section(text, '### Conditional grant').includes('conditional_options'));
  assert.ok(!/^In code: none\.$/m.test(section(text, '### IDEAS loop')), 'IDEAS loop is in code');
  assert.match(section(text, '### Acceptance'), /^In code:.*accept skill/m);
});

test('AS8: decisions.md says a stale dedupe key is refused', () => {
  const bullets = section(read('../../skills/_shared/decisions.md'), '## 2. Raise').split('\n');
  assert.ok(bullets.some((l, i) => {
    const near = bullets.slice(i, i + 4).join(' ');
    return near.includes('idempotency_mismatch') && near.includes('left terminal');
  }), 'idempotency_mismatch beside "left terminal"');
});

test('AS9: the Ship section names the merged items in per-item mode and rewrites a failing commit', () => {
  const ship = section(read('../../skills/run-wave/references/post-run.md'), '## Ship');
  assert.match(ship, /per-item mode[^.]*`items`[^.]*`merged`/);
  assert.match(ship, /rewrit[a-z]*[^.]*commit/i);
});

test('AS10: the Ship section says a failed post-merge step is asked once more, then a decision', () => {
  const ship = section(read('../../skills/run-wave/references/post-run.md'), '## Ship');
  assert.match(ship, /asked once more/);
  assert.match(ship, /`deviation` decision \(`retry` or `skip`/);
});

test('AS11: accept carries a Director mode section before its steps, and the guide lists it', () => {
  const text = skill();
  const director = text.indexOf('\n## Director mode\n');
  assert.ok(director >= 0 && director < text.indexOf('\n## Step '), 'Director mode precedes the first step');
  const body = section(text, '## Director mode');
  assert.ok(body.includes('run_in_background: true'));
  assert.ok(body.includes('A background agent dispatched by a director is not in director mode: it runs the steps below.'));
  const guide = read('../../../../current/docs/integration-guides/plugin-skills-hooks.md');
  assert.ok(guide.split('\n').some((l) => l.startsWith('|') && l.includes('/task-orchestrator:accept')), 'a guide row');
});

test('AS12: a lost run folder is rebuilt for Ship, from accept and from the Ship section', () => {
  const after = section(skill(), '## Step 5 - Hand to Ship');
  assert.ok(after.includes('step --ship'), 'Step 5 names step --ship');
  assert.ok(section(skill(), '## Open run').includes('`ended: true`'), 'membership without a folder is read from the seats');
  const ship = section(read('../../skills/run-wave/references/post-run.md'), '## Ship');
  for (const needle of ['Without the run folder', 'step --ship', 'run-wave/ship-request-v1', 'created', 'Step 7b']) assert.ok(ship.includes(needle), needle);
});
