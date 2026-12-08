// Doc-needle checks for item 0d4269e7: parsed-format (grammar) text leaves the bound skills, rules and
// mechanics text, which point at the grammar.* rules; a review ends in one `Verdict:` line, the old
// Spec:/Standards: pair accepted for one release. Oracles: record 0021 Consequences, the item's acceptance
// criteria and the frozen decisions D1-D8 of its task scope. Node 22, node:test, no dependencies.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/]$/, '');
const REPO = join(PLUGIN, '..', '..');
const lf = (s) => s.replaceAll('\r\n', '\n');
const read = (...p) => lf(readFileSync(join(PLUGIN, ...p), 'utf8'));
const rule = (key) => read('bundled-rules', key + '.md');
const skill = (...p) => read('skills', ...p);
const engineeringSkill = (...p) => read('..', 'task-orchestrator-engineering', 'skills', ...p);
const method = (file) => skill('run-wave', 'references', 'methods', file);

/** The text from the heading line that starts with `heading` to the next `## ` heading. */
function section(text, heading) {
  const start = text.split('\n').findIndex((l) => l.startsWith(heading));
  assert.ok(start >= 0, 'the "' + heading + '" heading exists');
  const lines = text.split('\n').slice(start);
  const next = lines.findIndex((l, i) => i > 0 && l.startsWith('## '));
  return (next === -1 ? lines : lines.slice(0, next)).join('\n');
}

const lacks = (text, needles, where) => {
  for (const n of needles) assert.equal(text.includes(n), false, where + ' still holds "' + n + '"');
};
const holds = (text, needles, where) => {
  for (const n of needles) assert.ok(text.includes(n), where + ' lacks "' + n + '"');
};

// Mechanics text says once how to get a grammar rule the dispatch did not give (D2).
const FETCH = '`config` `rules` when the dispatch did not give it';
const oneLine = (text) => text.replace(/\s+/g, ' ');

test('S1: review-method closes with a per-axis judgement and one overall verdict, with no line form', () => {
  const s = engineeringSkill('review-method', 'SKILL.md');
  lacks(s, ['Spec: Pass', 'Standards: Pass', 'one verdict per axis', 'one verdict line per axis'], 'review-method');
  holds(section(s, '## Verdict'), ['axis', 'overall verdict'], 'review-method Verdict');
});

test('S2: the dispositions method prose points at the grammar rule and keeps its answer schema', () => {
  const s = method('dispositions.md');
  const prose = s.slice(0, s.indexOf('## Output'));
  lacks(prose, ['N#', 'O#', 'of N disposed', 'of <N> disposed', '<sha|PR>'], 'dispositions prose');
  holds(prose, ['`grammar.finding-dispositions`'], 'dispositions prose');
  holds(oneLine(prose), [FETCH], 'dispositions prose');
  holds(section(s, '## Output'), ['{lines, count}'], 'dispositions Output');
});

test('S3: closure-lines and post-run Step 3 name the closure-record grammar and restate no line form', () => {
  const closure = method('closure-lines.md');
  const step3 = section(skill('run-wave', 'references', 'post-run.md'), '## Step 3');
  for (const [name, text] of [['closure-lines', closure], ['post-run Step 3', step3]]) {
    lacks(text, ['green at <sha>', 'Friction: <type', 'closure-notes rule 2'], name);
    holds(text, ['`grammar.closure-record`'], name);
  }
  holds(oneLine(closure), [FETCH], 'closure-lines');
  holds(oneLine(skill('run-wave', 'references', 'post-run.md')), [FETCH], 'post-run');
  lacks(closure, ['Deviations (before review)'], 'closure-lines');
});

test('S4: review-outcome reads one Verdict: line and accepts the old pair for one release', () => {
  const s = section(method('review-outcome.md'), '## Reading the review');
  holds(oneLine(s), ['`Verdict:`', '`Spec:`', '`Standards:`', 'one release', 'worse', 'findings-register', '`review-checklist`'], 'Reading the review');
  holds(s, ['`grammar.findings-register`'], 'Reading the review');
  holds(oneLine(s), [FETCH], 'Reading the review');
});

test('S5: the four rules point at the grammar rules and keep their point numbering', () => {
  const closure = rule('closure-notes');
  lacks(closure, ['green at', 'Review: pending'], 'closure-notes');
  holds(closure, ['`grammar.closure-record`', 'never counts', 'closure-record'], 'closure-notes');

  const claims = rule('review-cited-claims');
  const claude = claims.slice(claims.indexOf('## claude:'));
  lacks(claude, ['B1', 'B2', 'O1'], 'review-cited-claims claude section');
  holds(claude, ['`grammar.findings-register`', '`review-checklist`'], 'review-cited-claims claude section');

  const discipline = rule('orchestration-discipline');
  lacks(discipline, ['1000 characters', 'item:<item-id>#'], 'orchestration-discipline');
  holds(oneLine(discipline), ['`protocol.orchestrator` rule 3', 'finding-dispositions', '`orchestrator-confirmation`'], 'orchestration-discipline');

  const feature = rule('feature-closure');
  lacks(feature, ['guidance gives the line form'], 'feature-closure');
  holds(feature, ['`grammar.finding-dispositions`', '`orchestrator-confirmation`'], 'feature-closure');

  const points = (text) => (text.match(/^\d+\. /gm) || []).length;
  assert.deepEqual([closure, discipline, claims, feature].map(points), [7, 4, 4, 4]);
});

test('S6: the engineering references number scenarios without a literal id form', () => {
  lacks(engineeringSkill('test-authoring', 'references', 'scenarios-and-oracles.md'), ['S1, S2'], 'scenarios-and-oracles');
  lacks(engineeringSkill('planning-standards', 'references', 'test-strategy.md'), ['S1, S2'], 'test-strategy');
});

test('S7: implementation-standards says what happens to code built to answer a question', () => {
  const s = section(engineeringSkill('implementation-standards', 'SKILL.md'), '## Code built to answer a question');
  holds(oneLine(s), ['probe', 'these standards', 'agreed plan', "change's report"], 'the section');
  lacks(s, ['grammar.', '`implementation-notes`', '`session-tracking`', '`closure-notes`', 'purpose'], 'the section');
});

test('S8: the example schemas ask for the findings-register grammar, not a verdict line per axis', () => {
  for (const f of ['example-schemas.md', 'create-workflow.md']) {
    const s = skill('manage-schemas', 'references', f);
    lacks(s, ['one verdict line per axis', 'B1.. blocking', 'Spec: Pass', 'Standards: Pass'], f);
    holds(s, ['`Verdict:` line follow the findings-register grammar', 'tagged spec or standards'], f);
  }
});

const IMPLEMENT = join(REPO, '.claude', 'skills', 'implement');

test('S9: the implement skill files point at the grammar rules', (t) => {
  if (!existsSync(IMPLEMENT)) {
    t.skip('the project skills are absent (plugin cache)');
    return;
  }
  const wave = lf(readFileSync(join(IMPLEMENT, 'wave.md'), 'utf8'));
  const delegated = lf(readFileSync(join(IMPLEMENT, 'delegated.md'), 'utf8'));
  for (const [name, text] of [['wave.md', wave], ['delegated.md', delegated]]) {
    lacks(text, ['N of N disposed', 'fixed <sha|PR>', 'closure-notes` point 2', '(command, result,'], name);
    holds(oneLine(text), [FETCH], name);
  }
  holds(wave, ['`grammar.finding-dispositions`'], 'wave.md');
  holds(delegated, ['`grammar.closure-record`'], 'delegated.md');
});

const PLATES = join(REPO, 'docs', 'field-guide', 'src', 'plates');

test('S10: the field guide teaches note purposes', (t) => {
  if (!existsSync(PLATES)) {
    t.skip('field guide sources are absent (plugin cache)');
    return;
  }
  const plate = (f) => readFileSync(join(PLATES, f), 'utf8');
  holds(plate('09-orchestrating-a-run.html'), ['run-pointer</code>'], 'plate 09');
  holds(plate('10-improvement-loop.html'), ['closure-record</code>', 'dispatch-provenance</code>'], 'plate 10');
});
