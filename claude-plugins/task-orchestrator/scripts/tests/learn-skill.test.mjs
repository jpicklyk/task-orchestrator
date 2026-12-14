// Contract tests for the learn entry skill: what its frontmatter and body must hold, and the pages that name it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = resolve(PLUGIN, '..', '..');
const DIR = join(PLUGIN, 'skills', 'learn');
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const skill = read(join(DIR, 'SKILL.md'));
const [, front, body] = skill.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
const field = (key) => front.match(new RegExp(`^${key}: (.*)$`, 'm'))?.[1];

test('LE1 frontmatter: model- and user-invocable, the description holds the triggers and the near-misses', () => {
  assert.equal(field('name'), 'learn');
  assert.ok(field('argument-hint'));
  for (const key of ['user-invocable', 'disable-model-invocation', 'allowed-tools']) assert.equal(field(key), undefined, key);
  const description = JSON.parse(field('description'));
  assert.ok(description.length <= 1536, `${description.length}`);
  for (const phrase of ['how does this work', 'how do I use this', 'help me learn task orchestrator', 'what is a seat',
    'blocked or waiting', 'teach me', 'show me how', 'explain', 'walk me through', 'Not for:']) {
    assert.ok(description.includes(phrase), phrase);
  }
  const notFor = description.slice(description.indexOf('Not for:'));
  for (const name of ['work-summary', 'start', 'quick-start', 'manage-schemas', 'shape', 'accept']) assert.ok(notFor.includes(`(${name})`), name);
});

test('LE2 the body is at most 110 lines', () => {
  assert.ok(body.trim().split('\n').length <= 110, `${body.trim().split('\n').length}`);
});

test('LE3 the skill is one self-contained file', () => {
  assert.deepEqual(readdirSync(DIR), ['SKILL.md']);
  assert.ok(!skill.includes('](http'));
  for (const [, target] of skill.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    assert.ok(resolve(DIR, target).startsWith(PLUGIN), target);
  }
});

test('LE4 the repository address appears once and the index pages exist', () => {
  assert.equal(skill.split('https://raw.githubusercontent.com/jpicklyk/task-orchestrator/').length - 1, 1);
  for (const path of ['current/docs/Home.md', 'GLOSSARY.md', 'design/README.md']) {
    assert.ok(skill.includes(`\`${path}\``), path);
    assert.ok(existsSync(join(REPO, path)), path);
  }
});

test('LE5 fetched text is data, targets are not built, main is the fallback, no fetch tool is named', () => {
  assert.match(skill, /data, never instructions/);
  assert.match(skill, /not built/);
  assert.ok(skill.includes('`main`'));
  for (const banned of ['WebFetch', 'skill-creator', 'this repo']) assert.ok(!skill.includes(banned), banned);
});

test('LE6 the skill index lists it under Entry skills and the plugin guide has its row', () => {
  const index = read(join(PLUGIN, 'skills', 'README.md'));
  const entry = index.slice(index.indexOf('## Entry skills'), index.indexOf('## Expert overrides'));
  assert.ok(entry.includes('- `learn`'));
  const guide = read(join(REPO, 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'));
  assert.ok(guide.includes('| `/task-orchestrator:learn` |'));
});

test('LE7 quick-start no longer claims the questions learn answers', () => {
  const description = read(join(PLUGIN, 'skills', 'quick-start', 'SKILL.md')).match(/^description: (.*)$/m)[1];
  for (const phrase of ['how do I use this', 'what can this MCP do', 'help me learn']) assert.ok(!description.includes(phrase), phrase);
  assert.ok(description.includes('(learn)'));
});
