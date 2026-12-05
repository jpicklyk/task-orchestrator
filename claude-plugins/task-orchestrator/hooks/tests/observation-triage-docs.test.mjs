// Doc-needle checks for item 216a2239 (observation triage at child close). Oracle: the item's
// specification AC1 - the child-close dispositions and the triage rule that bounds `fixed`, which live
// in the dispositions and review-outcome method files that post-run Step 5 points to. Plugin-relative
// paths only, so the test passes from the plugin cache too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/]$/, '');
const REFS = join(PLUGIN, 'skills', 'run-wave', 'references');
const POST_RUN = readFileSync(join(REFS, 'post-run.md'), 'utf8');

function methodSection(file, title) {
  const text = readFileSync(join(REFS, 'methods', file), 'utf8');
  const m = new RegExp('^## ' + title + '$', 'm').exec(text);
  assert.ok(m, file + ' has a "' + title + '" section');
  const rest = text.slice(m.index + 3);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

test('AC1: child-close dispositions offer fixed, follow-up and accepted', () => {
  const para = methodSection('dispositions.md', 'Dispositions at child close');
  assert.ok(para.includes('`fixed <sha>`'));
  assert.ok(para.includes('`follow-up <item-id>`'));
  assert.ok(para.includes('`accepted: <reason>`'));
});

test('AC1: the Observation triage paragraph bounds fixed and keeps class for blocking findings', () => {
  const s = readFileSync(join(REFS, 'methods', 'review-outcome.md'), 'utf8');
  const para = methodSection('review-outcome.md', 'Observation triage');
  assert.ok(para.includes('exception, not the default'));
  assert.ok(para.includes('blocking\nfindings only') || para.includes('blocking findings only'));
  assert.ok(s.includes('mechanical'));
  assert.ok(s.includes('ruling-needed'));
});

test('AC4: no stale two-option disposition sentence remains in post-run', () => {
  assert.equal(POST_RUN.includes('follow-up\nitem created first, or'), false);
});

test('AC10: the Observation triage paragraph says fixSeat also names the seat of an observation fix', () => {
  const para = methodSection('review-outcome.md', 'Observation triage');
  assert.ok(para.includes('`class` is for blocking findings only'));
  assert.ok(para.includes('`fixSeat` also names the seat of an observation fix'));
});

test('AC10: methods/observation-fix.md judges the fix diff and names beyondFinding, and post-run points to it', () => {
  const text = readFileSync(join(REFS, 'methods', 'observation-fix.md'), 'utf8');
  assert.ok(/^# observation-fix$/m.test(text));
  assert.ok(/^## Judging the fix diff$/m.test(text));
  assert.ok(text.includes('beyondFinding'));
  assert.ok(POST_RUN.includes('methods/observation-fix.md'));
});

// Item a81f3b63 (step and R12 follow-ups, frozen test-plan S2, S4, S5, S7, S8). Oracles: the plan's
// literal wordings and the acceptance criteria; S7 is a regression pin that passes at base.

test('a81f3b63 S2 (AC1): post-run Cleanup says an abandoned close keeps both the snapshots and tokens/', () => {
  assert.ok(POST_RUN.includes('an abandoned close keeps both the snapshots and `tokens/`'));
});

test('a81f3b63 S4 (AC2): observation-fix.md names inputs.diff in its Judging section and its inputs line, and no pathspec-less diff command remains', () => {
  const text = readFileSync(join(REFS, 'methods', 'observation-fix.md'), 'utf8');
  const judging = methodSection('observation-fix.md', 'Judging the fix diff');
  assert.ok(judging.includes('`inputs.diff`'), 'Judging names inputs.diff');
  const inputsLine = text.split('\n').find((l) => l.includes('`inputs` holds'));
  assert.ok(inputsLine, 'an inputs line');
  assert.ok(inputsLine.includes('`diff`'), 'the inputs line lists diff');
  assert.equal(text.includes('git -C <worktree> diff <base>..HEAD'), false, 'the pathspec-less command is gone');
});

test('a81f3b63 S5 (AC3): observation-fix.md describes base as the HEAD the reviewer judged', () => {
  const text = readFileSync(join(REFS, 'methods', 'observation-fix.md'), 'utf8');
  assert.ok(text.includes('`base` (the HEAD the reviewer judged)'));
  assert.equal(text.includes('the sha the fix started from'), false);
});

test('a81f3b63 S7 (AC5, regression pin): review-outcome.md Output says fixSeat names the seat of a mechanical fix or of an observation fix', () => {
  const para = methodSection('review-outcome.md', 'Output');
  assert.ok(para.includes('names the seat of a mechanical fix or of an observation fix'));
});

test('a81f3b63 S8 (AC6): the Observation triage paragraph puts the Why: sentence before the class rule', () => {
  const para = methodSection('review-outcome.md', 'Observation triage');
  assert.ok(para.indexOf('Why:') >= 0);
  assert.ok(para.indexOf('Why:') < para.indexOf('`class` is for blocking findings only'));
});

// Fix cycle A1 of a81f3b63 (AC6, reviewer finding B1). Oracle: AC6 says the paragraph is hard-wrapped,
// and the lines just before it in the file are wrapped at 99 columns or fewer. The fixSeat sentence is
// the longest one, so its pinned needle (above) cannot show the wrap: every line is bounded here.
test('a81f3b63 S8b (AC6): every line of the Observation triage paragraph, through the end of the fixSeat sentence, is at most 99 columns', () => {
  const lines = readFileSync(join(REFS, 'methods', 'review-outcome.md'), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('**Observation triage.**'));
  assert.ok(start >= 0, 'the paragraph starts at a line that opens with **Observation triage.**');
  const fix = lines.findIndex((l, i) => i > start && l.includes('`fixSeat` also names'));
  assert.ok(fix > start, 'the fixSeat sentence is in the paragraph');
  let end = fix;
  while (end < lines.length && !lines[end].trimEnd().endsWith('.')) end += 1;
  assert.ok(end < lines.length, 'the fixSeat sentence ends at a line that ends with a full stop');
  const wide = [];
  for (let i = start; i <= end; i += 1) if (lines[i].length > 99) wide.push((i + 1) + ':' + lines[i].length);
  assert.deepEqual(wide, [], 'lines over 99 columns (line:length)');
});

// Fix cycle A1 of a81f3b63 (O6). The plan's S4 oracle forbids a pathspec-less diff command. A bare
// "diff <base>..HEAD`" needle matches the new inputs line, where the command is named and then
// restricted, so the oracle is stated per occurrence: each mention of the command says it is restricted.
test('a81f3b63 S4b (AC2): every mention of the diff <base>..HEAD command in observation-fix.md says it is restricted to the owned files', () => {
  const text = readFileSync(join(REFS, 'methods', 'observation-fix.md'), 'utf8');
  const needle = 'diff <base>..HEAD';
  const bare = [];
  let at = text.indexOf(needle);
  let count = 0;
  while (at !== -1) {
    count += 1;
    if (!text.slice(at, at + 80).includes('restricted to the item')) bare.push(text.slice(Math.max(0, at - 20), at + 60));
    at = text.indexOf(needle, at + 1);
  }
  assert.ok(count >= 1, 'the document still names the command');
  assert.deepEqual(bare, [], 'a mention of the command without its restriction');
});
