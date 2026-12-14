// Contract tests for the audit entry skill: its frontmatter and body, the run-audit steps it reads, the pages that name
// it and the rule that no user-facing text tells the user to type run-audit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMeta } from './workflow-harness.mjs';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = resolve(PLUGIN, '..', '..');
const DIR = join(PLUGIN, 'skills', 'audit');
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const split = (text) => text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
const skill = read(join(DIR, 'SKILL.md'));
const [, front, body] = split(skill);
const [, runFront, runBody] = split(read(join(PLUGIN, 'skills', 'run-audit', 'SKILL.md')));
const field = (text, key) => text.match(new RegExp(`^${key}: (.*)$`, 'm'))?.[1];
const section = (title) => body.split(/^## /m).find((s) => s.startsWith(`${title}\n`));

test('AU1 frontmatter: typed only, and the description says so and names the single-pass skills', () => {
  assert.equal(field(front, 'name'), 'audit');
  assert.equal(field(front, 'disable-model-invocation'), 'true');
  assert.equal(field(front, 'user-invocable'), undefined);
  assert.ok(field(front, 'argument-hint').includes('--result'));
  const description = JSON.parse(field(front, 'description'));
  assert.ok(description.length <= 1024, `${description.length}`);
  for (const phrase of ['only when the user types', 'auditing-codebase', 'auditing-documentation']) {
    assert.ok(description.includes(phrase), phrase);
  }
});

test('AU2 the body is short and the stop rules come first', () => {
  assert.ok(body.trim().split('\n').length <= 110, `${body.trim().split('\n').length}`);
  assert.equal(body.match(/^## (.*)$/m)[1], 'Stop first');
  const stop = section('Stop first');
  for (const text of ['/task-orchestrator:director off', 'auditing-codebase', 'auditing-documentation', '`Workflow`', 'ToolSearch']) {
    assert.ok(stop.includes(text), text);
  }
});

test('AU3 one self-contained file that reads run-audit, hands off to shape and creates nothing itself', () => {
  assert.deepEqual(readdirSync(DIR), ['SKILL.md']);
  assert.ok(!skill.includes('](http'));
  const links = [...skill.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]);
  assert.ok(links.includes('../run-audit/SKILL.md'));
  for (const link of links) {
    const target = resolve(DIR, link);
    assert.ok(target.startsWith(PLUGIN) && existsSync(target), target);
  }
  assert.ok(body.includes('`task-orchestrator:shape`'));
  assert.ok(!skill.includes('create-item'));
});

test('AU4 nothing of run-audit is restated, and every step the skill cites exists there', () => {
  for (const text of ['### Presets', '### Dispatch', 'audit/args-v2', '.mjs']) assert.ok(!skill.includes(text), text);
  const cited = [...new Set([...body.matchAll(/\bStep (\d)/g)].map((m) => m[1]))];
  assert.ok(cited.length >= 6, cited.join());
  for (const n of cited) assert.match(runBody, new RegExp(`^## Step ${n} - `, 'm'), `Step ${n}`);
  assert.deepEqual([...new Set(skill.match(/\$\{[^}]*\}/g))], ['${CLAUDE_PLUGIN_ROOT}']);
});

test('AU5 run-audit is neither typed nor loaded', () => {
  assert.equal(field(runFront, 'user-invocable'), 'false');
  assert.equal(field(runFront, 'disable-model-invocation'), 'true');
  assert.equal(field(runFront, 'argument-hint'), undefined);
  assert.ok(field(runFront, 'description').includes('/task-orchestrator:audit'));
});

test('AU6 the skill index and the guide name audit, and no user-facing text says to type run-audit', () => {
  const index = read(join(PLUGIN, 'skills', 'README.md'));
  const group = (title) => index.split(/^## /m).find((s) => s.startsWith(`${title}\n`));
  assert.match(group('Entry skills'), /^- `audit`$/m);
  assert.doesNotMatch(group('Entry skills'), /run-audit/);
  assert.match(group('Mechanics skills'), /^- `run-audit`$/m);
  const guide = read(join(REPO, 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'));
  assert.match(guide, /^\| `\/task-orchestrator:audit` \|/m);

  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  const typed = [...walk(join(PLUGIN, 'skills')), ...walk(join(REPO, 'current', 'docs'))]
    .filter((p) => p.endsWith('.md') && /(\/|task-orchestrator:)run-audit(?![\w-])(?!\/)/.test(read(p).replace(/\.\.\/run-audit\//g, '')))
    .map((p) => relative(REPO, p));
  assert.deepEqual(typed, []);
});

// The host lists a plugin workflow as a skill, so its meta is what a plain request to audit meets.
test('AU7 the listed workflow text sends a plain request to the single pass or the typed command', () => {
  const meta = loadMeta(join(PLUGIN, 'workflows', 'deep-codebase-audit.js'));
  for (const phrase of ['/task-orchestrator:audit', 'does not start it', 'single pass']) {
    assert.ok(meta.description.includes(phrase), phrase);
  }
  assert.match(meta.whenToUse, /^Never invoke this workflow for a plain request/);
  assert.doesNotMatch(`${meta.description} ${meta.whenToUse}`, /run-audit/);
});
