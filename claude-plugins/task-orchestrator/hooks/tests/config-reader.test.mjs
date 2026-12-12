// lib/config-reader.mjs is the one plugin reader of config.yaml facts; yaml-lite.mjs is its parser.
// Oracle: the declared fixture values and the file bytes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { projectFacts, parseRootId, isValidRootId, readClaudeCodeSection, parseOrchestrationConfig, parseRetrospectiveConfig } from '../lib/config-reader.mjs';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/\\]$/, '');

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'tests' || name === '.git') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(mjs|js)$/.test(name)) out.push(p);
  }
  return out;
}

test('only lib/config-reader.mjs imports yaml-lite.mjs', () => {
  const offenders = sources(PLUGIN)
    .filter((p) => /from\s+['"][^'"]*yaml-lite\.mjs['"]/.test(readFileSync(p, 'utf8')))
    .map((p) => relative(PLUGIN, p).split(sep).join('/'));
  assert.deepEqual(offenders, ['hooks/lib/config-reader.mjs']);
});

test('projectFacts and parseRootId read the project block', () => {
  assert.deepEqual(projectFacts('project:\n  rootId: abc-1\n  name: Demo\n'), { rootId: 'abc-1', name: 'Demo' });
  assert.equal(parseRootId('\uFEFFproject:\n  rootId: abc-1\n'), 'abc-1');
  assert.equal(parseRootId('project:\n  rootId: "../x"\n'), null);
  assert.equal(parseRootId('project:\n  name: Demo\n'), null);
  assert.equal(parseRootId(null), null);
  assert.deepEqual(projectFacts(undefined), { rootId: null, name: null });
});

test('isValidRootId accepts plain tokens only', () => {
  assert.equal(isValidRootId('abc-123'), true);
  for (const bad of ['', '-a', 'a/b', 'a.b', 'a b', null, 5]) assert.equal(isValidRootId(bad), false, String(bad));
});

test('the claude-code section lookup and facts fall back on absent or bad input', () => {
  assert.equal(readClaudeCodeSection('', 'retrospective'), null);
  assert.deepEqual(parseOrchestrationConfig(null), { mode: 'workflow', source: 'default', planApproval: 'dispatch' });
  assert.deepEqual(parseRetrospectiveConfig(null), { mode: 'nudge', minItems: 3, boundary: 'scope' });
});

const approvalOf = (body) => parseOrchestrationConfig(`extensions:\n  claude-code:\n${body}`).planApproval;

test('plan_approval reads each of its three values, quoted or in another case, beside any steering', () => {
  for (const value of ['materialize', 'inline', 'dispatch']) {
    assert.equal(approvalOf(`    plan_approval: ${value}\n`), value);
    assert.equal(approvalOf(`    steering: schema\n    plan_approval: "${value.toUpperCase()}"  # note\n`), value);
  }
});

test('plan_approval reads as dispatch when absent, unknown, commented out, misplaced or without an extensions block', () => {
  assert.equal(approvalOf('    steering: workflow\n'), 'dispatch');
  assert.equal(approvalOf('    plan_approval: build\n'), 'dispatch');
  assert.equal(approvalOf('    plan_approval:\n'), 'dispatch');
  assert.equal(approvalOf('    # plan_approval: inline\n    steering: workflow\n'), 'dispatch');
  assert.equal(approvalOf('    retrospective:\n      plan_approval: inline\n'), 'dispatch');
  for (const text of ['project:\n  rootId: x\n', 'plan_approval: inline\n', '', null]) {
    assert.equal(parseOrchestrationConfig(text).planApproval, 'dispatch', String(text));
  }
});
