// Contract tests for the start entry skill: its frontmatter and body, the three skills it fronts, the pages that name it
// and the rule that no user-facing text tells the user to type one of the fronted skills.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = resolve(PLUGIN, '..', '..');
const DIR = join(PLUGIN, 'skills', 'start');
const FRONTED = ['init', 'configure-server', 'adopt-project-scope'];
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const skill = read(join(DIR, 'SKILL.md'));
const [, front, body] = skill.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
const field = (text, key) => text.match(new RegExp(`^${key}: (.*)$`, 'm'))?.[1];

test('ST1 frontmatter: model- and user-invocable, the description holds the triggers, the load-first clause and the near-misses', () => {
  assert.equal(field(front, 'name'), 'start');
  assert.equal(field(front, 'argument-hint'), '"[--user] [--no-director] [project name] [--dry-run]"');
  for (const key of ['user-invocable', 'disable-model-invocation', 'allowed-tools']) assert.equal(field(front, key), undefined, key);
  const description = JSON.parse(field(front, 'description'));
  assert.ok(description.length <= 1024, `${description.length}`);
  for (const phrase of ['set up task orchestrator', 'get started', 'onboard me', 'first time setup', 'install task orchestrator', 'connect or reconfigure the server',
    'initialise this project', 'set up a knowledge base', 'set up a personal root', 'into project scope', 'not set up',
    'Load it first', 'Not for:']) {
    assert.ok(description.includes(phrase), phrase);
  }
  const notFor = description.slice(description.indexOf('Not for:'));
  for (const name of ['learn', 'tune', 'work-summary', 'shape', '/init']) assert.ok(notFor.includes(name), name);
});

test('ST2 the body is at most 110 lines and the rules come first', () => {
  assert.ok(body.trim().split('\n').length <= 110, `${body.trim().split('\n').length}`);
  assert.equal(body.match(/^## (.*)$/m)[1], 'Rules');
  assert.match(body, /Write nothing/);
});

test('ST3 one self-contained file whose links stay inside the plugin and which routes to the fronted skills', () => {
  assert.deepEqual(readdirSync(DIR), ['SKILL.md']);
  assert.ok(!skill.includes('](http'));
  for (const [, link] of skill.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    if (link === '') continue;
    const target = resolve(DIR, link);
    assert.ok(target.startsWith(PLUGIN) && existsSync(target), target);
  }
  for (const name of FRONTED) assert.ok(body.includes(`\`task-orchestrator:${name}\``), name);
  for (const text of ['--user', '/task-orchestrator:learn', '/task-orchestrator:shape']) assert.ok(body.includes(text), text);
});

test('ST4 state is read with list and overview, the connections are told apart and director mode is named', () => {
  for (const select of ['list', 'overview']) assert.ok(body.includes(`"tool": "items_read", "select": "${select}"`), select);
  for (const text of ['knowledge connection', 'runs_read', '/task-orchestrator:director off']) assert.ok(body.includes(text), text);
});

test('ST5 the fronted skills are model-only and still loadable by the model', () => {
  for (const name of FRONTED) {
    const head = read(join(PLUGIN, 'skills', name, 'SKILL.md')).split('\n---')[0];
    assert.equal(field(head, 'user-invocable'), 'false', name);
    assert.equal(field(head, 'disable-model-invocation'), undefined, name);
    const description = JSON.parse(field(head, 'description'));
    assert.ok(description.startsWith('Internal, loaded by start:') && !description.includes('Use when'), name);
  }
});

test('ST6 no rationale pointers, project paths, shell calls or price talk', () => {
  for (const banned of ['skill-creator', 'this repo', 'WebFetch', 'design/', 'curl', '$']) assert.ok(!skill.includes(banned), banned);
});

test('ST7 the skill index lists it under Entry skills and the plugin guide has its row', () => {
  const index = read(join(PLUGIN, 'skills', 'README.md'));
  const entry = index.slice(index.indexOf('## Entry skills'), index.indexOf('## Expert overrides'));
  assert.ok(entry.includes('- `start`'));
  const guide = read(join(REPO, 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'));
  assert.ok(guide.includes('| `/task-orchestrator:start` |'));
});

const walk = (path) => (statSync(path).isDirectory()
  ? readdirSync(path).flatMap((name) => walk(join(path, name)))
  : [path]);

// The places a user reads an instruction from: the plugin's hooks, scripts and skills, the docs and the deploy files.
const USER_FACING = [
  join(PLUGIN, 'hooks'), join(PLUGIN, 'scripts', 'lib'), join(PLUGIN, 'skills'),
  join(REPO, 'README.md'), join(REPO, 'SECURITY.md'), join(REPO, 'docker-compose.yml'),
  join(REPO, 'current', 'docs'), join(REPO, '.claude', 'commands'),
];

const typed = /\/task-orchestrator:(init|configure-server|adopt-project-scope)\b|(?<![\w/-])\/(configure-server|adopt-project-scope)(?![\w/-])/;

test('ST8 no user-facing text tells the user to type a fronted skill', () => {
  // seeded lines first: a pattern that matched nothing would pass the sweep
  for (const line of ['run `/task-orchestrator:init` in your project', '(per /configure-server)',
    'type /task-orchestrator:configure-server', '`/task-orchestrator:adopt-project-scope --dry-run`', 'run /adopt-project-scope.']) {
    assert.ok(typed.test(line), line);
  }
  for (const line of ['invoke `task-orchestrator:init`', 'see skills/configure-server/SKILL.md',
    '[`configure-server`](../configure-server/SKILL.md)', 'run `/task-orchestrator:start`', "Claude Code's own /init"]) {
    assert.ok(!typed.test(line), line);
  }
  const hits = USER_FACING.flatMap(walk)
    .filter((path) => /\.(mjs|md|json|yml|yaml)$/.test(path) && !/\.test\.mjs$/.test(path) && !/[\\/]fixtures[\\/]/.test(path))
    .flatMap((path) => read(path).split('\n')
      .map((line, i) => (typed.test(line) ? `${relative(REPO, path)}:${i + 1}: ${line.trim().slice(0, 100)}` : null))
      .filter(Boolean));
  assert.deepEqual(hits, []);
});
