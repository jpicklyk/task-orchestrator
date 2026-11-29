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

test('AC1: the Observation triage paragraph bounds fixed and keeps the Fail recipe for blocking findings', () => {
  const s = readFileSync(join(REFS, 'methods', 'review-outcome.md'), 'utf8');
  const para = methodSection('review-outcome.md', 'Observation triage');
  assert.ok(para.includes('exception, not the default'));
  assert.ok(para.includes('implementer-a<n>'));
  assert.ok(para.includes('no planner amendment'));
  assert.ok(para.includes('blocking\nfindings only') || para.includes('blocking findings only'));
  assert.ok(para.includes('--findings'));
  assert.ok(s.includes('mechanical'));
  assert.ok(s.includes('ruling-needed'));
});

test('AC4: no stale two-option disposition sentence remains in post-run', () => {
  assert.equal(POST_RUN.includes('follow-up\nitem created first, or'), false);
});
