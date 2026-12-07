// Doc-needle checks for the closure-notes delta change (retrospective scoring, run-wave post-run
// wording, field guide plate 10). Node 22, node:test, no dependencies.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/]$/, '');
const read = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');

const RETRO = read('skills', 'session-retrospective', 'SKILL.md');
const POST_RUN = read('skills', 'run-wave', 'references', 'post-run.md');
const PLATE_10 = join(PLUGIN, '..', '..', 'docs', 'field-guide', 'src', 'plates', '10-improvement-loop.html');

test('retrospective SKILL drops the files list, token bands and context-loss clause', () => {
  for (const needle of ['combined deduplicated files list', '50 tokens', 'context loss']) {
    assert.ok(!RETRO.includes(needle), 'retrospective SKILL must not contain "' + needle + '"');
  }
});

test('retrospective SKILL names the derivability sample and retro-metrics, and carries no dated work-note baseline', () => {
  for (const needle of ['derivable', 'retro-metrics']) {
    assert.ok(RETRO.includes(needle), 'retrospective SKILL must contain "' + needle + '"');
  }
  assert.equal(RETRO.includes('1127'), false, 'the 1127 baseline lives in config, not SKILL.md');
});

test('run-wave post-run no longer asks for files touched', () => {
  assert.ok(!POST_RUN.includes('files touched'), 'post-run.md must not contain "files touched"');
});

test('run-wave post-run Step 3 teaches the closure-notes line formats', () => {
  const start = POST_RUN.indexOf('## Step 3');
  const end = POST_RUN.indexOf('\n## ', start + 1);
  const step3 = POST_RUN.slice(start, end);
  for (const needle of ['grammar.closure-record', 'closure-notes']) {
    assert.ok(step3.includes(needle), 'post-run Step 3 must contain "' + needle + '"');
  }
});

test('run-wave closure-lines method file returns run-level friction once', () => {
  const method = read('skills', 'run-wave', 'references', 'methods', 'closure-lines.md');
  for (const needle of ['runFriction', 'is returned once as `runFriction`']) {
    assert.ok(method.includes(needle), 'methods/closure-lines.md must contain "' + needle + '"');
  }
});

test('manage-schemas edit-workflow no longer teaches a change-log description', () => {
  const edit = read('skills', 'manage-schemas', 'references', 'edit-workflow.md');
  assert.ok(!edit.includes('What changed;'), 'edit-workflow.md must not contain "What changed;"');
});

test('field guide plate 10 no longer states the token-band sparse rule', (t) => {
  if (!existsSync(PLATE_10)) {
    t.skip('field guide sources are absent (plugin cache)');
    return;
  }
  const plate = readFileSync(PLATE_10, 'utf8');
  assert.ok(!plate.includes('50 tokens'), 'plate 10 must not contain "50 tokens"');
});
