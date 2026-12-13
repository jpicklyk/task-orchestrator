// Text pins of the shape skill: it is instructions, so what can regress is its size, its links, a project's own note
// key or type name creeping in, or an index row going missing. Node 22, node:test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const SKILL_DIR = join(PLUGIN, 'skills', 'shape');
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const skill = () => read(join(SKILL_DIR, 'SKILL.md'));
const references = () => readdirSync(join(SKILL_DIR, 'references')).map((n) => join(SKILL_DIR, 'references', n));

const frontmatter = (text) => text.slice(4, text.indexOf('\n---\n', 4));
const body = (text) => text.slice(text.indexOf('\n---\n', 4) + 5);
const linksOf = (text) => [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);

test('SH1: shape is model- and user-invocable, with a description within the listing cap', () => {
  const front = frontmatter(skill());
  assert.match(front, /^name: shape$/m);
  assert.match(front, /^argument-hint: /m);
  assert.doesNotMatch(front, /^(user-invocable|disable-model-invocation):/m);
  const description = /^description: "(.+)"$/m.exec(front)[1];
  assert.ok(description.length <= 1536, `description is ${description.length} characters`);
  for (const phrase of ['break this down', 'plan this feature', 'what should we build next', 'reprioritise', 'Not for:']) {
    assert.ok(description.includes(phrase), phrase);
  }
});

test('SH2: the body is at most 120 lines', () => {
  const lines = body(skill()).trimEnd().split('\n').length;
  assert.ok(lines <= 120, `${lines} lines`);
});

test('SH3: every link resolves inside the plugin and none leaves it', () => {
  for (const file of [join(SKILL_DIR, 'SKILL.md'), ...references()]) {
    for (const link of linksOf(read(file))) {
      assert.ok(!/^https?:/.test(link), `${file}: ${link}`);
      const path = link.split('#')[0];
      if (!path) continue;
      const target = resolve(dirname(file), path);
      assert.ok(!relative(PLUGIN, target).startsWith('..'), `${file}: ${link} leaves the plugin`);
      assert.ok(existsSync(target), `${file}: ${link} is missing`);
    }
  }
});

test('SH4: references are one level deep', () => {
  for (const file of references()) {
    assert.deepEqual(linksOf(read(file)).filter((l) => !l.startsWith('#')), [], file);
  }
});

test('SH5: it loads breakdown and names no template key or type', () => {
  assert.ok(skill().includes('task-orchestrator:breakdown'));
  const banned = [
    'feature-summary', 'work-breakdown', 'acceptance-criteria', 'intent', 'diagnosis',
    'feature', 'story', 'bug', 'task', 'entry', 'topic', 'source',
  ];
  for (const file of [join(SKILL_DIR, 'SKILL.md'), ...references()]) {
    const text = read(file);
    for (const name of banned) assert.ok(!text.includes(`\`${name}\``), `${file} names ${name}`);
  }
});

test('SH6: the index lists it as an entry skill and the guide has its command row', () => {
  const index = read(join(PLUGIN, 'skills', 'README.md'));
  const from = index.indexOf('## Entry skills');
  assert.ok(index.slice(from, index.indexOf('\n## ', from + 3)).includes('- `shape`'));
  const guide = read(join(PLUGIN, '..', '..', 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'));
  assert.match(guide, /^\| `\/task-orchestrator:shape` \| .+ \|$/m);
});
