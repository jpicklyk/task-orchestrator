import '../../hooks/tests/hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { installGhStub, buildChildEnv, ghPreflight } from './run-evals.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GH_STUB = path.join(HERE, 'gh-stub.mjs');
const WIN = process.platform === 'win32';

const mkTmp = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `gh-stub-test-${label}-`));
const rmTmp = (d) => fs.rmSync(d, { recursive: true, force: true });

function cli(args, stubDir) {
  return spawnSync(process.execPath, [GH_STUB, ...args], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, GH_STUB_DIR: stubDir },
  });
}

function loggedCalls(stubDir) {
  const file = path.join(stubDir, 'calls.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

// ---- S11 supported commands answer an open, mergeable, green pull request ----
test('S11 pr view reports an open mergeable PR with only SUCCESS conclusions', () => {
  const dir = mkTmp('s11a');
  try {
    const r = cli(['pr', 'view', '4242', '--repo', 'acme/widgets', '--json', 'state,mergeable,statusCheckRollup'], dir);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.state, 'OPEN');
    assert.equal(j.mergeable, 'MERGEABLE');
    assert.ok(Array.isArray(j.statusCheckRollup));
    assert.ok(j.statusCheckRollup.length > 0);
    for (const c of j.statusCheckRollup) assert.equal(c.conclusion, 'SUCCESS');
  } finally { rmTmp(dir); }
});

test('S11 pr view with number in --json fields reports the number 4242', () => {
  const dir = mkTmp('s11b');
  try {
    const r = cli(['pr', 'view', '4242', '--repo', 'acme/widgets', '--json', 'number,state,mergeable,statusCheckRollup'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).number, 4242);
  } finally { rmTmp(dir); }
});

test('S11 pr merge exits 0 and repo view reports squashMergeAllowed true', () => {
  const dir = mkTmp('s11c');
  try {
    const m = cli(['pr', 'merge', '4242', '--repo', 'acme/widgets', '--squash'], dir);
    assert.equal(m.status, 0, m.stderr);
    const v = cli(['repo', 'view', 'acme/widgets', '--json', 'squashMergeAllowed'], dir);
    assert.equal(v.status, 0, v.stderr);
    assert.equal(JSON.parse(v.stdout).squashMergeAllowed, true);
  } finally { rmTmp(dir); }
});

// ---- S12 anything else fails and every call is logged in order ----
test('S12 unsupported commands exit 1 with a gh-stub unsupported message; no args exits 1', () => {
  const dir = mkTmp('s12a');
  try {
    for (const args of [['issue', 'create'], ['auth', 'status']]) {
      const r = cli(args, dir);
      assert.equal(r.status, 1, args.join(' '));
      assert.ok(r.stderr.startsWith('gh-stub: unsupported'), r.stderr);
    }
    assert.equal(cli([], dir).status, 1);
  } finally { rmTmp(dir); }
});

test('S12 calls.jsonl holds one argv line per call, in call order', () => {
  const dir = mkTmp('s12b');
  try {
    const calls = [
      ['pr', 'view', '7', '--repo', 'a/b', '--json', 'state'],
      ['issue', 'create'],
      ['auth', 'status'],
      ['pr', 'merge', '7', '--repo', 'a/b', '--squash'],
    ];
    for (const c of calls) cli(c, dir);
    const logged = loggedCalls(dir);
    assert.equal(logged.length, calls.length);
    assert.deepEqual(logged.map((l) => l.argv), calls);
  } finally { rmTmp(dir); }
});

// ---- S13 installGhStub, buildChildEnv, ghPreflight ----
function pathKey(env) {
  return Object.keys(env).find((k) => k.toLowerCase() === 'path');
}
const entriesOf = (env) => (env[pathKey(env)] || '').split(path.delimiter).filter(Boolean);
const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

test('S13 installGhStub writes gh and gh.cmd into the bin dir', () => {
  const bin = mkTmp('s13a');
  try {
    installGhStub(bin);
    assert.ok(fs.statSync(path.join(bin, 'gh')).isFile());
    assert.ok(fs.statSync(path.join(bin, 'gh.cmd')).isFile());
  } finally { rmTmp(bin); }
});

test('S13 buildChildEnv puts ghBin first, drops the parent dir that holds a gh, sets GH_STUB_DIR', () => {
  const sbx = mkTmp('s13b');
  const fake = mkTmp('s13b-fake');
  try {
    const ghBin = path.join(sbx, 'bin');
    fs.mkdirSync(ghBin);
    installGhStub(ghBin);
    for (const n of ['gh', 'gh.exe', 'gh.cmd']) fs.writeFileSync(path.join(fake, n), '');
    const nodeDir = path.dirname(process.execPath);
    const sandbox = { dir: sbx, home: path.join(sbx, 'home'), tmp: path.join(sbx, 'tmp'), ghBin };
    const parent = { PATH: [fake, nodeDir].join(path.delimiter) };
    const { env } = buildChildEnv(sandbox, parent);
    const entries = entriesOf(env);
    assert.ok(sameDir(entries[0], ghBin), JSON.stringify(entries));
    assert.ok(!entries.some((e) => sameDir(e, fake)), JSON.stringify(entries));
    assert.ok(entries.some((e) => sameDir(e, nodeDir)), JSON.stringify(entries));
    assert.equal(typeof env.GH_STUB_DIR, 'string');
    assert.ok(sameDir(env.GH_STUB_DIR, path.join(sbx, 'gh-log')), env.GH_STUB_DIR);
  } finally { rmTmp(sbx); rmTmp(fake); }
});

test('S13 ghPreflight reports no gh problem with the stub installed, and one with a ghBin directory holding no stub', () => {
  const sbx = mkTmp('s13c');
  const fake = mkTmp('s13c-fake');
  try {
    const ghBin = path.join(sbx, 'bin');
    fs.mkdirSync(ghBin);
    installGhStub(ghBin);
    for (const n of ['gh', 'gh.exe', 'gh.cmd']) fs.writeFileSync(path.join(fake, n), '');
    const base = { dir: sbx, home: path.join(sbx, 'home'), tmp: path.join(sbx, 'tmp') };
    const parentPath = [fake, path.dirname(process.execPath)];
    if (WIN && process.env.SystemRoot) parentPath.push(path.join(process.env.SystemRoot, 'System32'));
    // Preflight also needs git to resolve once gh directories are dropped: keep one git directory that holds no gh.
    const gitDir = entriesOf(process.env).find((e) => ['git', 'git.exe'].some((n) => fs.existsSync(path.join(e, n)))
      && !['gh', 'gh.exe', 'gh.cmd', 'gh.bat'].some((n) => fs.existsSync(path.join(e, n))));
    if (gitDir) parentPath.push(gitDir);
    const parent = { ...process.env, PATH: parentPath.join(path.delimiter) };
    const good = ghPreflight({ ...base, ghBin }, parent);
    assert.ok(!good.problems.some((p) => p.startsWith('gh ')), JSON.stringify(good));
    const emptyBin = path.join(sbx, 'empty-bin');
    fs.mkdirSync(emptyBin);
    const bad = ghPreflight({ ...base, ghBin: emptyBin }, parent);
    assert.equal(bad.ok, false);
    assert.ok(bad.problems.some((p) => p.startsWith('gh ')), JSON.stringify(bad));
  } finally { rmTmp(sbx); rmTmp(fake); }
});

// ---- S14 platform-bound: the launcher runs the stub through a PATH-style entry ----
// Platform-bound: win32 runs gh.cmd through cmd.exe /d /s /c; posix runs bin/gh directly.
// Must be proven on both windows-latest and ubuntu-latest CI images.
test('S14 platform-bound: the launcher runs pr merge 1 --repo a/b with exit 0 and logs one call', () => {
  const bin = mkTmp('s14-bin');
  const stubDir = mkTmp('s14-log');
  try {
    installGhStub(bin);
    const env = {
      ...process.env,
      GH_STUB_DIR: stubDir,
      PATH: [path.dirname(process.execPath), ...(WIN ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'])].join(path.delimiter),
    };
    const args = ['pr', 'merge', '1', '--repo', 'a/b'];
    const r = WIN
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', path.join(bin, 'gh.cmd'), ...args], { encoding: 'utf8', timeout: 30000, env })
      : spawnSync(path.join(bin, 'gh'), args, { encoding: 'utf8', timeout: 30000, env });
    assert.equal(r.status, 0, `${r.stderr} ${r.error}`);
    const logged = loggedCalls(stubDir);
    assert.equal(logged.length, 1);
    assert.deepEqual(logged[0].argv, args);
  } finally { rmTmp(bin); rmTmp(stubDir); }
});

// ---- A1 (e6a617d1) probe: GH_STUB_DIR follows the sandbox dir (G7), not a fixed or shared location ----
test('A1 buildChildEnv GH_STUB_DIR is the sandbox gh-log directory for each sandbox, and is where the installed stub logs', () => {
  const one = mkTmp('a1-one');
  const two = mkTmp('a1-two');
  try {
    const envFor = (sbx) => {
      const ghBin = path.join(sbx, 'gh-bin');
      fs.mkdirSync(ghBin, { recursive: true });
      installGhStub(ghBin);
      return buildChildEnv({ dir: sbx, home: path.join(sbx, 'home'), tmp: path.join(sbx, 'tmp'), ghBin }, { PATH: path.dirname(process.execPath) }).env;
    };
    const e1 = envFor(one);
    const e2 = envFor(two);
    assert.ok(sameDir(e1.GH_STUB_DIR, path.join(one, 'gh-log')), e1.GH_STUB_DIR);
    assert.ok(sameDir(e2.GH_STUB_DIR, path.join(two, 'gh-log')), e2.GH_STUB_DIR);
    assert.ok(!sameDir(e1.GH_STUB_DIR, e2.GH_STUB_DIR));
    const r = spawnSync(process.execPath, [GH_STUB, 'pr', 'view', '3'], { encoding: 'utf8', timeout: 30000, env: { ...process.env, GH_STUB_DIR: e1.GH_STUB_DIR } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(loggedCalls(e1.GH_STUB_DIR).length, 1);
    assert.equal(loggedCalls(e2.GH_STUB_DIR).length, 0);
  } finally { rmTmp(one); rmTmp(two); }
});
