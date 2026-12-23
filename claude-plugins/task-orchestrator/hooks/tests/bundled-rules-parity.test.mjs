// S14/S15 (19bbe0b7 test-plan): the plugin's bundled-rules/ directory is the sole source of the
// bundled rules and carries a hash manifest whose last entry is the current hash. Oracle: task-scope
// TS2 and TS5.

import './hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  'declarations-extractor',
  'protocol.commit',
  'commit-message',
  'feature-closure',
  'seat-conduct',
  'check-remote-first',
  'grammar.closure-record',
  'grammar.findings-register',
  'grammar.finding-dispositions',
  'grammar.test-plan',
];
// A retired key keeps its manifest entry (it shipped, so its hash history is append-only) but has no
// body file: loadBundledRules skips a key whose body is missing, so nothing is pushed for it.
const RETIRED_KEYS = ['commit-discipline'];
const BODY_KEYS = KEYS.filter((k) => !RETIRED_KEYS.includes(k));
const BUNDLED_DIR = fileURLToPath(new URL('../../bundled-rules/', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const REPO_RULES_DIR = join(REPO_ROOT, '.taskorchestrator', 'rules');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const manifest = JSON.parse(readFileSync(join(BUNDLED_DIR, 'manifest.json'), 'utf-8'));

test('bundled-rules holds exactly the rule files of KEYS less RETIRED_KEYS and the manifest names exactly KEYS', () => {
  const mdKeys = readdirSync(BUNDLED_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3))
    .sort();
  assert.deepEqual(mdKeys, [...BODY_KEYS].sort());
  assert.ok(manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest));
  assert.deepEqual(Object.keys(manifest).sort(), [...KEYS].sort());
});

for (const key of RETIRED_KEYS) {
  test(`retired ${key}: manifest entry kept (non-empty, duplicate-free sha256 hexes) and no body file`, () => {
    const hashes = manifest[key];
    assert.ok(Array.isArray(hashes) && hashes.length > 0);
    for (const h of hashes) assert.match(h, /^[0-9a-f]{64}$/);
    assert.equal(new Set(hashes).size, hashes.length);
    assert.equal(existsSync(join(BUNDLED_DIR, `${key}.md`)), false);
  });
}

for (const key of BODY_KEYS) {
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
    ['check-attr', 'eol', '--', 'claude-plugins/task-orchestrator/bundled-rules/protocol.commit.md'],
    { cwd: REPO_ROOT, encoding: 'utf-8' },
  );
  assert.match(out.trim(), /eol: lf$/);
});

// ---- 75f0e354 (O9, O10) ----

const MAX_RULE_BODY_BYTES = 16384; // the server's per-rule limit (rule PUT rejects larger bodies)
const MANIFEST_REL = 'claude-plugins/task-orchestrator/bundled-rules/manifest.json';

for (const key of BODY_KEYS) {
  test(`75f0e354 S16: bundled ${key} normalized body is within the ${MAX_RULE_BODY_BYTES}-byte rule limit`, () => {
    const bytes = normalizeForFingerprint(readFileSync(join(BUNDLED_DIR, `${key}.md`)));
    assert.ok(bytes.length <= MAX_RULE_BODY_BYTES, `${key} is ${bytes.length} bytes`);
  });
}

// The guard protects the hashes of rules that have shipped: it walks main's first-parent history
// (origin/main when present), the states main itself pointed at, and starts at the merge-base of
// HEAD and that ref, so a branch that is behind main, or a release branch, is checked against
// history it actually contains. A key that exists only on an unmerged branch may still be removed.
// First-parent only: a feature branch merged with a merge commit brings its intermediate commits
// into main's reachable history, and an unreleased hash a later commit on that branch replaced
// (protocol.commit 94b00b79, replaced in 17faec787 before #859 merged) was never a state of main.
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

test('75f0e354 S17: manifest.json is append-only across released history (main first-parent history) — every historical hash list is a prefix of the current one', () => {
  const commits = execFileSync('git', ['log', '--first-parent', '--format=%H', releasedBase(), '--', MANIFEST_REL], { cwd: REPO_ROOT, encoding: 'utf-8' })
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

// ---- 75147ad1 (P12 G): no workspace copy of a bundled key, unless intended ----
//
// A workspace rule file named after a bundled key wins the key (planBundledSync: exact Set.has on the
// key), so the project would stop receiving the bundled rule. Oracle for "would override": listRuleFiles
// (direct *.md files only, case-sensitive suffix, key = name minus .md, no recursion, [] when the
// directory is absent) and planBundledSync's case-sensitive key match.

// Later items append the project keys that deliberately replace a bundled rule.
const INTENDED_OVERRIDES = ['declarations-extractor'];

function unintendedOverrides(rulesDir, bundledKeys, allowList) {
  let entries;
  try {
    entries = readdirSync(rulesDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const bundled = new Set(bundledKeys);
  const allowed = new Set(allowList);
  const keys = entries
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name.slice(0, -3))
    .filter((k) => bundled.has(k) && !allowed.has(k));
  return [...new Set(keys)].sort();
}

function staleOverrides(allowList, bundledKeys) {
  const bundled = new Set(bundledKeys);
  return [...new Set(allowList)].filter((k) => !bundled.has(k)).sort();
}

function withTempRules(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'bundled-parity-'));
  try {
    for (const rel of files) {
      const target = join(dir, ...rel.split('/'));
      if (rel.endsWith('/')) {
        mkdirSync(target, { recursive: true });
      } else {
        mkdirSync(join(target, '..'), { recursive: true });
        writeFileSync(target, 'placeholder rule body');
      }
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('75147ad1 S1: .taskorchestrator/rules holds no file for a bundled key beyond the intended overrides', () => {
  assert.deepEqual(unintendedOverrides(REPO_RULES_DIR, BODY_KEYS, INTENDED_OVERRIDES), []);
  // Without the allow-list the project's full override of the generic extractor rule is reported.
  assert.deepEqual(unintendedOverrides(REPO_RULES_DIR, BODY_KEYS, []), ['declarations-extractor']);
  assert.deepEqual(INTENDED_OVERRIDES, ['declarations-extractor']);
});

test('75147ad1 S2: a file named after a bundled key, not allow-listed, is reported; a project-only key is not', () => {
  withTempRules(['seat-conduct.md', 'live-checks.md'], (dir) => {
    assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, []), ['seat-conduct']);
  });
});

test('75147ad1 S3: an allow-listed bundled key passes', () => {
  withTempRules(['seat-conduct.md', 'live-checks.md'], (dir) => {
    assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, ['seat-conduct']), []);
  });
});

test('75147ad1 S4: a directory holding only project keys has no override', () => {
  withTempRules(['live-checks.md', 'red-first.md'], (dir) => {
    assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, []), []);
  });
});

test('75147ad1 S5: an empty directory and an absent directory both report no override and do not throw', () => {
  withTempRules([], (dir) => {
    assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, []), []);
    assert.deepEqual(unintendedOverrides(join(dir, 'does-not-exist'), BODY_KEYS, []), []);
  });
});

test('75147ad1 S6: an allow-list entry for a non-bundled key is stale; the real allow-list has none', () => {
  assert.deepEqual(staleOverrides(['not-a-bundled-key', 'seat-conduct'], BODY_KEYS), ['not-a-bundled-key']);
  assert.deepEqual(staleOverrides(INTENDED_OVERRIDES, BODY_KEYS), []);
});

test('75147ad1 S7: names that cannot override a bundled key are not reported (case, extension, directory, nesting)', () => {
  withTempRules(
    [
      'Protocol.Entry-Seat.md',
      'review-scoping.MD',
      'closure-notes.md.bak',
      'planning-sweeps.md/',
      'sub/seat-conduct.md',
      'seat-conduct .md',
    ],
    (dir) => {
      assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, []), []);
    },
  );
});

test('75147ad1 probes: duplicate allow-list entries, order independence, replay', () => {
  withTempRules(['review-scoping.md', 'closure-notes.md', 'seat-conduct.md'], (dir) => {
    const first = unintendedOverrides(dir, BODY_KEYS, []);
    assert.deepEqual(first, ['closure-notes', 'review-scoping', 'seat-conduct']);
    assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, []), first);
    assert.deepEqual(unintendedOverrides(dir, BODY_KEYS, ['closure-notes', 'closure-notes']), ['review-scoping', 'seat-conduct']);
    assert.deepEqual(
      unintendedOverrides(dir, [...BODY_KEYS].reverse(), ['review-scoping', 'seat-conduct']),
      ['closure-notes'],
    );
  });
  assert.deepEqual(staleOverrides(['x', 'x'], BODY_KEYS), ['x']);
});
