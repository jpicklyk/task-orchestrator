// Contract tests for the tune entry skill: what its frontmatter and body must hold, and the pages that name it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = resolve(PLUGIN, '..', '..');
const DIR = join(PLUGIN, 'skills', 'tune');
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const skill = read(join(DIR, 'SKILL.md'));
const [, front, body] = skill.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
const field = (key) => front.match(new RegExp(`^${key}: (.*)$`, 'm'))?.[1];

test('TU1 frontmatter: model- and user-invocable, the description holds the triggers, the load-first clause and the near-misses', () => {
  assert.equal(field('name'), 'tune');
  assert.ok(field('argument-hint'));
  for (const key of ['user-invocable', 'disable-model-invocation', 'allowed-tools']) assert.equal(field(key), undefined, key);
  const description = JSON.parse(field('description'));
  assert.ok(description.length <= 1024, `${description.length}`);
  for (const phrase of ['is our process working', 'what keeps recurring', 'what does it cost', 'make reviews cheaper',
    'change our workflow', 'add a gate', 'too strict', 'look at the proposals', 'Load it first', 'Not for:']) {
    assert.ok(description.includes(phrase), phrase);
  }
  const notFor = description.slice(description.indexOf('Not for:'));
  for (const name of ['shape', '(audit)', 'accept', 'learn', 'work-summary', 'start']) assert.ok(notFor.includes(name), name);
  assert.ok(!description.includes('run-audit'), 'run-audit is not typed');
});

test('TU2 the body is at most 110 lines and the rules come first', () => {
  assert.ok(body.trim().split('\n').length <= 110, `${body.trim().split('\n').length}`);
  assert.ok(body.indexOf('## Rules') < body.indexOf('## Route'));
  assert.match(body, /before the user says yes/);
  assert.match(body, /writes nothing/);
});

test('TU3 one self-contained file whose links stay inside the plugin and reach the skills it routes to', () => {
  assert.deepEqual(readdirSync(DIR), ['SKILL.md']);
  assert.ok(!skill.includes('](http'));
  const targets = [...skill.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((m) => resolve(DIR, m[1]));
  for (const target of targets) {
    assert.ok(target.startsWith(PLUGIN), target);
    assert.ok(existsSync(target), target);
  }
  for (const path of ['review-retrospectives/SKILL.md', 'review-proposals/SKILL.md', '_shared/layer-test.md']) {
    assert.ok(targets.includes(resolve(DIR, '..', path)), path);
  }
  assert.ok(skill.includes('task-orchestrator:manage-schemas'));
  assert.ok(skill.includes('task-orchestrator:shape'));
});

test('TU4 the two review skills stay user-only, which is why they are read and not invoked', () => {
  for (const name of ['review-proposals', 'review-retrospectives']) {
    assert.match(read(join(PLUGIN, 'skills', name, 'SKILL.md')), /^disable-model-invocation: true$/m, name);
  }
  assert.match(skill, /Skill tool refuses/);
});

test('TU5 health reads the report tool and director mode dispatches in the background', () => {
  for (const select of ['usage', 'gates', 'rollup', 'refusals']) {
    assert.ok(skill.includes(`"tool": "report", "select": "${select}"`), select);
  }
  assert.match(skill, /run_in_background: true/);
  assert.match(skill, /knowledge connection/);
});

test('TU6 no rationale pointers, project paths or price talk', () => {
  for (const banned of ['skill-creator', 'this repo', 'WebFetch', 'design/', '$']) assert.ok(!skill.includes(banned), banned);
});

test('TU7 the skill index lists it under Entry skills and the plugin guide has its row', () => {
  const index = read(join(PLUGIN, 'skills', 'README.md'));
  const entry = index.slice(index.indexOf('## Entry skills'), index.indexOf('## Expert overrides'));
  assert.ok(entry.includes('- `tune`'));
  const guide = read(join(REPO, 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'));
  assert.ok(guide.includes('| `/task-orchestrator:tune` |'));
});
