// S14/S15 (19bbe0b7 test-plan): the plugin's bundled rules mirror this repo's rules and carry a
// hash manifest whose last entry is the current hash. Oracle: task-scope TS2 and TS5.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { normalizeForFingerprint } from '../config-sync.mjs';

const KEYS = [
  'protocol.entry-seat',
  'protocol.in-phase-seat',
  'protocol.read-only-agent',
  'protocol.orchestrator',
  'commit-discipline',
  'review-scoping',
  'closure-notes',
  'review-cited-claims',
  'planning-sweeps',
  'orchestration-discipline',
];
const BUNDLED_DIR = fileURLToPath(new URL('../../bundled-rules/', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const REPO_RULES_DIR = join(REPO_ROOT, '.taskorchestrator', 'rules');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const manifest = JSON.parse(readFileSync(join(BUNDLED_DIR, 'manifest.json'), 'utf-8'));

test('bundled-rules holds exactly the rule files named in KEYS and the manifest names exactly those keys', () => {
  const mdKeys = readdirSync(BUNDLED_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3))
    .sort();
  assert.deepEqual(mdKeys, [...KEYS].sort());
  assert.ok(manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest));
  assert.deepEqual(Object.keys(manifest).sort(), [...KEYS].sort());
});

for (const key of KEYS) {
  test(`bundled ${key}: body equals the repo rule after normalization`, () => {
    const bundled = normalizeForFingerprint(readFileSync(join(BUNDLED_DIR, `${key}.md`)));
    const repo = normalizeForFingerprint(readFileSync(join(REPO_RULES_DIR, `${key}.md`)));
    assert.deepEqual(bundled, repo);
  });

  test(`manifest ${key}: non-empty, duplicate-free lowercase sha256 hexes, current hash last`, () => {
    const hashes = manifest[key];
    assert.ok(Array.isArray(hashes) && hashes.length > 0);
    for (const h of hashes) assert.match(h, /^[0-9a-f]{64}$/);
    assert.equal(new Set(hashes).size, hashes.length);
    const current = sha256(normalizeForFingerprint(readFileSync(join(BUNDLED_DIR, `${key}.md`))));
    assert.equal(hashes[hashes.length - 1], current);
  });
}

test('.gitattributes pins bundled-rules/*.md to LF', () => {
  const out = execFileSync(
    'git',
    ['check-attr', 'eol', '--', 'claude-plugins/task-orchestrator/bundled-rules/commit-discipline.md'],
    { cwd: REPO_ROOT, encoding: 'utf-8' },
  );
  assert.match(out.trim(), /eol: lf$/);
});

// ---- 75f0e354 (O9, O10) ----

const MAX_RULE_BODY_BYTES = 16384; // the server's per-rule limit (rule PUT rejects larger bodies)
const MANIFEST_REL = 'claude-plugins/task-orchestrator/bundled-rules/manifest.json';

for (const key of KEYS) {
  test(`75f0e354 S16: bundled ${key} normalized body is within the ${MAX_RULE_BODY_BYTES}-byte rule limit`, () => {
    const bytes = normalizeForFingerprint(readFileSync(join(BUNDLED_DIR, `${key}.md`)));
    assert.ok(bytes.length <= MAX_RULE_BODY_BYTES, `${key} is ${bytes.length} bytes`);
  });
}

// The guard protects the hashes of rules that have shipped: it walks only commits reachable from
// main (origin/main when present), and starts at the merge-base of HEAD and that ref, so a branch
// that is behind main, or a release branch, is checked against history it actually contains. A key
// that exists only on an unmerged branch may still be removed.
function releasedBase() {
  for (const ref of ['origin/main', 'main']) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: REPO_ROOT, stdio: 'ignore' });
    } catch {
      continue; // try the next ref
    }
    return execFileSync('git', ['merge-base', 'HEAD', ref], { cwd: REPO_ROOT, encoding: 'utf-8' }).trim();
  }
  assert.fail('neither origin/main nor main is available: check out with full history (fetch-depth 0)');
}

test('75f0e354 S17: manifest.json is append-only across released history (commits reachable from main) — every historical hash list is a prefix of the current one', () => {
  const commits = execFileSync('git', ['log', '--format=%H', releasedBase(), '--', MANIFEST_REL], { cwd: REPO_ROOT, encoding: 'utf-8' })
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  assert.ok(commits.length > 0, 'manifest.json must have git history (fixture precondition)');
  for (const sha of commits) {
    let past;
    try {
      past = JSON.parse(execFileSync('git', ['show', `${sha}:${MANIFEST_REL}`], { cwd: REPO_ROOT, encoding: 'utf-8' }));
    } catch {
      continue; // the file did not exist (or was removed) in that commit
    }
    for (const [key, hashes] of Object.entries(past)) {
      const now = manifest[key];
      assert.ok(Array.isArray(now), `key ${key} (present in ${sha.slice(0, 8)}) was dropped from the manifest`);
      assert.deepEqual(
        now.slice(0, hashes.length),
        hashes,
        `history of ${key} at ${sha.slice(0, 8)} is not a prefix of the current list (a hash was dropped or reordered)`,
      );
    }
  }
});
