// "Notes filled" is defined in one plugin file, skills/_shared/notes-filled.md. Each reader of an item's readiness links
// to it and says what it does with an item whose notes are not filled; none restates the definition.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const SKILLS = join(PLUGIN, 'skills');
const DEFINITION = join(SKILLS, '_shared', 'notes-filled.md');
const SKIP_DIRS = new Set(['node_modules', 'tests']);
const READERS = ['post-plan-workflow', 'ralph', 'run-wave'];

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const skill = (name) => read(join(SKILLS, name, 'SKILL.md'));
const definition = () => {
  assert.ok(existsSync(DEFINITION), 'skills/_shared/notes-filled.md exists');
  return read(DEFINITION);
};

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
    const path = join(dir, e.name);
    out.push(path);
    if (e.isDirectory()) out.push(...walk(path));
  }
  return out;
}

test('exactly one plugin Markdown file holds the definition, and no skill file is named for "refined"', () => {
  assert.ok(existsSync(DEFINITION), 'skills/_shared/notes-filled.md exists');
  const holders = walk(PLUGIN)
    .filter((p) => p.endsWith('.md') && /every required queue-phase note/i.test(read(p)))
    .map((p) => relative(PLUGIN, p).replaceAll('\\', '/'));
  assert.deepEqual(holders, ['skills/_shared/notes-filled.md']);
  const refined = walk(SKILLS).map((p) => relative(SKILLS, p)).filter((p) => /refined/i.test(p));
  assert.deepEqual(refined, []);
});

test('the definition says how to read it, what counts, what it sits on, and that it judges presence only', () => {
  const text = definition();
  for (const part of ['gateStatus.missing', 'schemaFree', '#items_read-next']) {
    assert.ok(text.includes(part), `notes-filled.md names ${part}`);
  }
  assert.match(text, /judg/i, 'whether a present note is good is left to judgement');
});

test('each reader links to the definition on the line that says what it does with notes not filled', () => {
  const silent = READERS.filter(
    (name) => !skill(name).split('\n').some((l) => l.includes('](../_shared/notes-filled.md') && /not filled/i.test(l)),
  );
  assert.deepEqual(silent, []);
});

test('no reader restates the readiness rule', () => {
  const restated = skill('post-plan-workflow')
    .split('\n')
    .filter((l) => l.includes('gateStatus.missing') && l.includes('schemaFree'));
  assert.deepEqual(restated, [], 'post-plan-workflow does not restate how to read "notes filled"');
  assert.ok(!skill('run-wave').includes('notes already exist'), 'run-wave does not require pre-existing notes');
});
