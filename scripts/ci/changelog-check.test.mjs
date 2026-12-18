import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkChangelog, checkFragment, isBehaviourPath } from './changelog-check.mjs';

const GOOD = '### Fixed\n\n- **Server: `advance` names the decision.** It now reports the pending id.\n  A wrapped line.\n';
const f = (path, status = 'A') => ({ status, path });
const run = (files, over = {}) => checkChangelog({ files, read: () => GOOD, ...over });

test('a well-formed fragment passes, with every area and heading', () => {
  assert.deepEqual(checkFragment(GOOD), []);
  const all = ['Breaking Changes', 'Added', 'Changed', 'Fixed', 'Removed', 'Security']
    .map((h, i) => `### ${h}\n\n- **${['Server', 'Plugin', 'Engineering', 'Docs'][i % 4]}: One.** Two.\n`)
    .join('\n');
  assert.deepEqual(checkFragment(all), []);
});

test('fragment failures: heading, bullet shape, area, empty', () => {
  const bad = (text) => assert.notDeepEqual(checkFragment(text), [], text);
  bad('### Plugin\n\n- **Plugin: x.** y\n'); // old heading
  bad('### Highlights\n\n- **Server: x.** y\n'); // release-only heading
  bad('## Added\n\n- **Server: x.** y\n');
  bad('### Added\n\n- **Other: x.** y\n'); // unknown area
  bad('### Added\n\n- **Server: no period** y\n');
  bad('### Added\n\n- **Server: x.**\n'); // no text
  bad('### Added\n\n- plain bullet\n');
  bad('### Added\n\nstray paragraph\n');
  bad('- **Server: x.** y\n'); // no heading
  bad('### Added\n'); // no bullet
  bad('');
});

test('behaviour change needs a fragment unless the body opts out', () => {
  for (const p of ['current/src/main/kotlin/A.kt', 'claude-plugins/task-orchestrator/skills/x/SKILL.md', 'Dockerfile', 'docker-compose.yml', 'server.json']) {
    assert.equal(isBehaviourPath(p), true, p);
    assert.equal(run([f(p, 'M')]).length, 1, p);
  }
  assert.deepEqual(run([f('current/src/main/kotlin/A.kt', 'M'), f('changelog.d/ab12cd34.md')]), []);
  assert.deepEqual(run([f('Dockerfile', 'M')], { body: 'x\nChangelog: none (build-only)\n' }), []);
  assert.equal(run([f('Dockerfile', 'M')], { body: 'Changelog: none ()' }).length, 1);
  assert.equal(run([f('Dockerfile', 'M')], { body: 'Changelog: none' }).length, 1);
});

test('tests, evals, docs and CI are not behaviour', () => {
  for (const p of ['current/src/test/kotlin/A.kt', 'claude-plugins/task-orchestrator/hooks/tests/a.test.mjs', 'claude-plugins/task-orchestrator/evals/x.json', 'docs/a.md', '.github/workflows/test.yml', 'scripts/ci/a.mjs', 'changelog.d/README.md']) {
    assert.equal(isBehaviourPath(p), false, p);
  }
  assert.deepEqual(run([f('docs/a.md', 'M')]), []);
});

test('an added fragment is checked, an untouched or deleted one is not', () => {
  assert.equal(checkChangelog({ files: [f('changelog.d/ab12cd34.md')], read: () => '### Plugin\n- x\n' }).length > 0, true);
  assert.deepEqual(checkChangelog({ files: [f('changelog.d/ab12cd34.md', 'D')], read: () => { throw new Error('read'); } }), []);
  assert.deepEqual(checkChangelog({ files: [f('docs/a.md', 'M')], read: () => { throw new Error('read'); } }), []);
});

test('CHANGELOG.md only in a release pull request, which needs no fragment', () => {
  assert.equal(run([f('CHANGELOG.md', 'M')]).length, 1);
  const files = [f('CHANGELOG.md', 'M'), f('server.json', 'M'), f('changelog.d/ab12cd34.md', 'D')];
  assert.deepEqual(run(files, { headRef: 'release-pr/v5.0.0' }), []);
  assert.equal(run(files, { headRef: 'feature/x' }).length > 0, true);
});
