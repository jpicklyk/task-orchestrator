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

test('headings that are all invalid are reported as such, not as missing', () => {
  assert.ok(checkFragment('### Plugin\n\n- **Plugin: x.** y\n').some((p) => p.startsWith('no valid heading')));
  assert.ok(checkFragment('- **Server: x.** y\n').some((p) => p.startsWith('no heading')));
});

test('CRLF line endings pass in a fragment and in the body opt-out', () => {
  assert.deepEqual(checkFragment(GOOD.replace(/\n/g, '\r\n')), []);
  assert.deepEqual(run([f('Dockerfile', 'M')], { body: 'x\r\nChangelog: none (internal: build)\r\ny' }), []);
});

test('a pure rename of a fragment is not checked, a renamed and edited one is', () => {
  const old = '### Plugin\n- x\n';
  const read = () => old;
  const pure = { status: 'R', from: 'changelog.d/aaaaaaaa.md', path: 'changelog.d/bbbbbbbb.md', pure: true };
  assert.deepEqual(checkChangelog({ files: [pure], read }), []);
  assert.equal(checkChangelog({ files: [{ ...pure, pure: false }], read }).length > 0, true);
});

test('a release pull request builds the release notes for its version', () => {
  const log = (extra = '') => `# Changelog\n\n## [5.1.0] - 2026-12-20\n\n${extra}\n\n### Added\n\n- **Server: x.** y\n`;
  const full = log('A summary.\n\n### Highlights\n\n- One.');
  const vp = 'VERSION_MAJOR=5\nVERSION_MINOR=1\nVERSION_PATCH=0\n';
  const files = [f('CHANGELOG.md', 'M'), f('version.properties', 'M')];
  const go = (changelog, headRef = 'release-pr/v5.1.0', props = vp) =>
    checkChangelog({ files, headRef, read: (p) => (p === 'CHANGELOG.md' ? changelog : props) });
  assert.deepEqual(go(full), []);
  assert.match(go(log('A summary.'))[0], /Highlights/);
  assert.match(go(log('### Highlights\n\n- One.'))[0], /no summary/);
  assert.match(go(full.replace('5.1.0', '5.0.9'))[0], /no "## \[5.1.0\]"/);
  // not a server release, a candidate, or another branch: not built
  assert.deepEqual(go(log(), 'release-pr/v5.1.0', 'VERSION_MAJOR=5\nVERSION_MINOR=0\nVERSION_PATCH=0\n'), []);
  assert.deepEqual(go(log(), 'release-pr/v5.1.0-rc.1'), []);
  assert.equal(go(log(), 'feature/x').length > 0, true); // CHANGELOG.md edit outside a release PR, no release build
});
