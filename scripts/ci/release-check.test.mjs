import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease, parseTag, parseVersionProperties } from './release-check.mjs';

function fixture({ props = 'VERSION_MAJOR=5\nVERSION_MINOR=0\nVERSION_PATCH=0\n', entries }) {
  const root = mkdtempSync(join(tmpdir(), 'release-check-'));
  writeFileSync(join(root, 'version.properties'), props);
  mkdirSync(join(root, '.claude-plugin'));
  const plugins = [];
  for (const e of entries) {
    const dir = join(root, 'claude-plugins', e.dir ?? e.name, '.claude-plugin');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ name: e.name, version: e.pluginVersion }));
    plugins.push({ name: e.name, version: e.version, source: e.source ?? `./claude-plugins/${e.dir ?? e.name}` });
  }
  writeFileSync(join(root, '.claude-plugin/marketplace.json'), JSON.stringify({ plugins }));
  return root;
}

const core = (over = {}) => ({ name: 'task-orchestrator', version: '5.0.0', pluginVersion: '5.0.0', ...over });

test('parseTag accepts stable and rc, rejects others', () => {
  assert.deepEqual(parseTag('v5.0.0'), { base: '5.0.0', major: '5', rc: null });
  assert.equal(parseTag('v5.0.0-rc.2').rc, 2);
  for (const bad of ['5.0.0', 'v5.0', 'v5.0.0-beta', 'v5.0.0-rc', 'v5.0.0-rc.1.2']) assert.equal(parseTag(bad), null, bad);
});

test('parseVersionProperties', () => {
  assert.equal(parseVersionProperties('VERSION_MAJOR=4\nVERSION_MINOR=0\nVERSION_PATCH=2\n').base, '4.0.2');
  assert.equal(parseVersionProperties('VERSION_MAJOR=4\n'), null);
});

test('consistent repo passes, with and without a tag', () => {
  const root = fixture({ entries: [core(), { name: 'task-orchestrator-engineering', version: '0.1.0', pluginVersion: '0.1.0' }] });
  assert.deepEqual(checkRelease({ root }), []);
  assert.deepEqual(checkRelease({ root, tag: 'v5.0.0' }), []);
});

test('a candidate tag needs the core plugin at -rc.N and other -rc. plugins at the same N', () => {
  const rc = (v) => ({ version: v, pluginVersion: v });
  const ok = fixture({ entries: [core(rc('5.0.0-rc.1')), { name: 'task-orchestrator-engineering', ...rc('0.1.0') }] });
  assert.deepEqual(checkRelease({ root: ok, tag: 'v5.0.0-rc.1' }), []);
  const stale = fixture({ entries: [core()] });
  assert.match(checkRelease({ root: stale, tag: 'v5.0.0-rc.1' })[0], /must end in -rc\.1/);
  const wrongN = fixture({ entries: [core(rc('5.0.0-rc.1'))] });
  assert.match(checkRelease({ root: wrongN, tag: 'v5.0.0-rc.2' })[0], /must end in -rc\.2/);
  const other = fixture({ entries: [core(rc('5.0.0-rc.2')), { name: 'task-orchestrator-engineering', ...rc('0.2.0-rc.1') }] });
  assert.match(checkRelease({ root: other, tag: 'v5.0.0-rc.2' })[0], /task-orchestrator-engineering 0\.2\.0-rc\.1 must end in -rc\.2/);
});

test('a stable tag refuses any plugin prerelease suffix', () => {
  const root = fixture({ entries: [core({ version: '5.0.0-rc.1', pluginVersion: '5.0.0-rc.1' })] });
  assert.match(checkRelease({ root, tag: 'v5.0.0' })[0], /has a prerelease suffix/);
  assert.deepEqual(checkRelease({ root }), []); // no tag: consistency only
});

test('tag base must equal version.properties', () => {
  const root = fixture({ entries: [core()] });
  assert.match(checkRelease({ root, tag: 'v5.0.1' })[0], /does not match version.properties/);
  assert.match(checkRelease({ root, tag: 'nonsense' })[0], /not vX\.Y\.Z/);
});

test('marketplace entry and plugin.json must agree', () => {
  const root = fixture({ entries: [core({ version: '5.0.1' })] });
  assert.match(checkRelease({ root })[0], /marketplace version 5\.0\.1 != plugin\.json 5\.0\.0/);
});

test('core plugin shares the server major; other plugins do not have to', () => {
  const old = fixture({ entries: [core({ version: '4.0.1', pluginVersion: '4.0.1' })] });
  assert.match(checkRelease({ root: old })[0], /must share the server major 5/);
  const other = fixture({ entries: [core(), { name: 'task-orchestrator-engineering', version: '0.1.1', pluginVersion: '0.1.1' }] });
  assert.deepEqual(checkRelease({ root: other }), []);
});

test('sources must be relative so they follow the marketplace ref', () => {
  const root = fixture({ entries: [core({ source: 'github:someone/else' })] });
  assert.match(checkRelease({ root })[0], /relative path/);
});

test('the real repository is consistent', () => {
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  assert.deepEqual(checkRelease({ root }), []);
});
