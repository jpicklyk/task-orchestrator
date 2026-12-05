// An installed plugin is a copy of this folder only, so a relative Markdown link that climbs out of it is broken for
// every user. Every relative link in a plugin Markdown file must resolve inside the plugin folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', 'tests']);

function markdownFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...markdownFiles(join(dir, e.name)));
    } else if (e.name.endsWith('.md')) out.push(join(dir, e.name));
  }
  return out;
}

const LINK = /\]\(([^)\s]+)\)/g;

test('no relative link in a plugin Markdown file points outside the plugin folder', () => {
  const escapes = [];
  for (const file of markdownFiles(PLUGIN)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(LINK)) {
      const target = m[1].split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
      const rel = relative(PLUGIN, resolve(dirname(file), target));
      if (rel.startsWith('..') || isAbsolute(rel)) escapes.push(`${relative(PLUGIN, file)} -> ${m[1]}`);
    }
  }
  assert.deepEqual(escapes, [], 'links that leave the plugin folder:\n' + escapes.join('\n'));
});
