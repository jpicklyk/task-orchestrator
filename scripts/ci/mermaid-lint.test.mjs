import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSemicolons, scan } from './mermaid-lint.mjs';

const diagram = (kind, ...lines) => ['# Doc', '```mermaid', kind, ...lines, '```'].join('\n');

test('reports a semicolon inside sequence-diagram text', () => {
  const md = diagram('sequenceDiagram', '  Note over A,B: one; two', '  A->>B: ok', '  B-->>A: three; four');
  assert.deepEqual(findSemicolons(md), [4, 6]);
});

test('still reads a diagram that opens with front matter', () => {
  const md = diagram('---\ntitle: t\n---\nsequenceDiagram', '  A->>B: one; two');
  assert.deepEqual(findSemicolons(md), [7]);
});

test('accepts entities, comments and a closing semicolon', () => {
  const md = diagram('sequenceDiagram', '  %% a; b', '  A->>B: one#59; two #quot;x#quot;', '  A->>B: done;');
  assert.deepEqual(findSemicolons(md), []);
});

test('ignores other diagram types and text outside diagrams', () => {
  const md = `a; b\n${diagram('flowchart LR', '  A["a; b"] --> B; C')}\n\`\`\`js\nconst a = 1; const b = 2;\n\`\`\``;
  assert.deepEqual(findSemicolons(md), []);
});

test('every tracked Mermaid sequence diagram is free of unencoded semicolons', () => {
  assert.deepEqual(scan(resolve(fileURLToPath(import.meta.url), '../../..')), []);
});
