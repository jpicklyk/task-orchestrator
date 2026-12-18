import { test } from 'node:test';
import assert from 'node:assert/strict';
import { absolutizeLinks, buildReleaseNotes, extractSection } from './release-notes.mjs';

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

test('repo-relative links become GitHub links at the tag; URLs, anchors and mailto stay', () => {
  const T = 'https://github.com/jpicklyk/task-orchestrator/blob/v5.0.0';
  assert.equal(absolutizeLinks('[a](current/docs/x.md) [b](./y.md#z) [c](/z.md "t")', 'v5.0.0'), `[a](${T}/current/docs/x.md) [b](${T}/y.md#z) [c](${T}/z.md "t")`);
  for (const keep of ['[a](https://x.dev/p)', '[a](http://x.dev)', '[a](#anchor)', '[a](mailto:a@b.dev)', '[a](//cdn.dev/p)']) {
    assert.equal(absolutizeLinks(keep, 'v5.0.0'), keep);
  }
  const log = LOG.replace('Five is a major release.', 'Five is a major release; see [upgrading](current/docs/upgrading-to-5.md).')
    .replace('- One.', '- [One](docs/one.md).')
    .replace('Back up the volume first.', 'Back up the [volume](https://example.dev/v) first.');
  const { body } = buildReleaseNotes(log, 'v5.0.0');
  assert.ok(body.includes(`[upgrading](${T}/current/docs/upgrading-to-5.md)`));
  assert.ok(body.includes(`- [One](${T}/docs/one.md).`));
  assert.ok(body.includes('[volume](https://example.dev/v)'));
  assert.ok(body.endsWith(`[Full changelog for 5.0.0](${T}/CHANGELOG.md)\n`));
});

test('a CRLF changelog builds the same body', () => {
  const { body } = buildReleaseNotes(LOG.replace(/\n/g, '\r\n'), 'v5.0.0');
  assert.equal(body, buildReleaseNotes(LOG, 'v5.0.0').body);
});
