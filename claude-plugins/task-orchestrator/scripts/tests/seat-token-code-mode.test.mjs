// deb34891: every SEAT TOKEN paragraph tells a Code Mode seat to re-read its token file in each REPL script.
// A seat once kept the token in a REPL variable that a later script reused for test output, so its next
// call sent the wrong value and the seat stopped seat-token-rejected. The paragraph is written in four
// renderers (the workflow scripts cannot import a shared constant), so this guard checks each one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LINE = 'read the token file again inside each REPL script';
const RENDERERS = [
  'workflows/implement-wave.js',
  'workflows/review-wave.js',
  'scripts/run-exec-lib.mjs',
];

test('deb34891: each file that renders a SEAT TOKEN paragraph carries the Code Mode token line once per token paragraph', () => {
  for (const rel of RENDERERS) {
    const src = readFileSync(join(PLUGIN, rel), 'utf8');
    const paragraphs = (src.match(/`SEAT TOKEN: run \$\{/g) || []).length;
    assert.ok(paragraphs > 0, `${rel}: expected at least one SEAT TOKEN paragraph`);
    const lines = src.split(LINE).length - 1;
    assert.equal(lines, paragraphs, `${rel}: ${paragraphs} SEAT TOKEN paragraph(s) but ${lines} Code Mode token line(s)`);
  }
});
