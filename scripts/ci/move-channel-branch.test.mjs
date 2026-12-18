import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { moveChannelBranch } from './move-channel-branch.mjs';

const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];

// A work clone with a bare repository as `origin`; each helper returns the new commit sha.
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'move-branch-'));
  const g = (cwd, ...a) => execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8' }).trim();
  const bare = join(dir, 'origin.git');
  const work = join(dir, 'work');
  g(dir, 'init', '--bare', '-b', 'main', bare);
  g(dir, 'init', '-b', 'main', work);
  g(work, 'remote', 'add', 'origin', bare);
  const commit = (file, text, msg) => {
    writeFileSync(join(work, file), text);
    g(work, 'add', file);
    g(work, 'commit', '-m', msg);
    return g(work, 'rev-parse', 'HEAD');
  };
  return { g, work, bare, commit };
}

const tree = (g, cwd, ref) => g(cwd, 'rev-parse', `${ref}^{tree}`);

test('an absent branch is created at the commit', () => {
  const { g, work, bare, commit } = repo();
  const c1 = commit('a', '1', 'one');
  assert.equal(moveChannelBranch({ cwd: work, branch: 'stable-5', commit: c1 }), 'created');
  assert.equal(g(bare, 'rev-parse', 'stable-5'), c1);
});

test('a descendant commit sets the branch to the commit itself', () => {
  const { g, work, bare, commit } = repo();
  const c1 = commit('a', '1', 'one');
  moveChannelBranch({ cwd: work, branch: 'stable', commit: c1 });
  const c2 = commit('a', '2', 'two');
  assert.equal(moveChannelBranch({ cwd: work, branch: 'stable', commit: c2 }), 'set');
  assert.equal(g(bare, 'rev-parse', 'stable'), c2);
});

test('a commit that does not descend from the tip gets a fast-forward merge with its tree', () => {
  const { g, work, bare, commit } = repo();
  const base = commit('a', '1', 'base');
  g(work, 'checkout', '-q', '-b', 'release/5.1');
  const backport = commit('a', 'backport', 'fix on the release line');
  moveChannelBranch({ cwd: work, branch: 'stable', commit: backport });
  g(work, 'checkout', '-q', 'main');
  g(work, 'reset', '-q', '--hard', base);
  const next = commit('b', 'next', 'release from main');

  assert.equal(moveChannelBranch({ cwd: work, branch: 'stable', commit: next }), 'merged');
  const tip = g(bare, 'rev-parse', 'stable');
  assert.equal(tree(g, bare, tip), tree(g, work, next));
  assert.deepEqual(g(bare, 'rev-list', '--parents', '-n', '1', tip).split(' ').slice(1), [backport, next]);
  assert.equal(g(bare, 'log', '-1', '--format=%an', tip), 'github-actions[bot]');
  // the move was a fast-forward of the branch: the old tip is an ancestor of the new one
  g(bare, 'merge-base', '--is-ancestor', backport, tip);
});

test('re-running a move that already happened changes nothing', () => {
  const { g, work, bare, commit } = repo();
  const base = commit('a', '1', 'base');
  g(work, 'checkout', '-q', '-b', 'release/5.1');
  const backport = commit('a', 'backport', 'fix');
  moveChannelBranch({ cwd: work, branch: 'stable', commit: backport });
  g(work, 'checkout', '-q', 'main');
  g(work, 'reset', '-q', '--hard', base);
  const next = commit('b', 'next', 'main');
  moveChannelBranch({ cwd: work, branch: 'stable', commit: next });
  const tip = g(bare, 'rev-parse', 'stable');
  assert.equal(moveChannelBranch({ cwd: work, branch: 'stable', commit: next }), 'current');
  assert.equal(g(bare, 'rev-parse', 'stable'), tip);
});
