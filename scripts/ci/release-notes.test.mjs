import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReleaseNotes, extractSection } from './release-notes.mjs';

const LOG = `# Changelog

## [5.0.0] - 2026-12-20

Five is a major release. Upgrade the server and the plugin together.

### Highlights

- One.
- Two.

### Upgrading

Back up the volume first.

### Added

- **Server: x.** y

---

## [4.0.1] - 2026-01-01

Old.

### Highlights

- Old.
`;

test('extractSection stops at the next version and matches the header as plain text', () => {
  const s = extractSection(LOG, '5.0.0');
  assert.ok(s.some((l) => l.startsWith('### Added')));
  assert.ok(!s.some((l) => l.includes('Old.')));
  assert.equal(extractSection(LOG, '5x0x0'), null);
  assert.equal(extractSection(LOG, '5.0.'), null);
});

test('body holds summary, highlights, upgrading and a link, and nothing else', () => {
  const { body, problems } = buildReleaseNotes(LOG, 'v5.0.0');
  assert.equal(problems, undefined);
  assert.equal(
    body,
    'Five is a major release. Upgrade the server and the plugin together.\n\n### Highlights\n\n- One.\n- Two.\n\n### Upgrading\n\nBack up the volume first.\n\n' +
      '[Full changelog for 5.0.0](https://github.com/jpicklyk/task-orchestrator/blob/v5.0.0/CHANGELOG.md)\n',
  );
});

test('Upgrading is omitted when absent', () => {
  const { body } = buildReleaseNotes(LOG, 'v4.0.1');
  assert.ok(!body.includes('Upgrading'));
  assert.ok(body.startsWith('Old.\n\n### Highlights'));
});

test('a missing section, summary or Highlights fails; a candidate tag is refused', () => {
  assert.match(buildReleaseNotes(LOG, 'v9.9.9').problems[0], /no "## \[9.9.9\]"/);
  const noSummary = LOG.replace('Five is a major release. Upgrade the server and the plugin together.\n', '');
  assert.match(buildReleaseNotes(noSummary, 'v5.0.0').problems[0], /no summary/);
  const noHl = LOG.replace('### Highlights\n\n- One.\n- Two.\n\n', '');
  assert.match(buildReleaseNotes(noHl, 'v5.0.0').problems[0], /Highlights/);
  assert.equal(buildReleaseNotes(LOG, 'v5.0.0-rc.1').problems.length, 1);
  assert.equal(buildReleaseNotes(LOG, 'nope').problems.length, 1);
});
