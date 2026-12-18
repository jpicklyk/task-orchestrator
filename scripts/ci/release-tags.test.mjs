import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideRelease } from './release-tags.mjs';

const own = (tag, tags) => {
  const d = decideRelease(tag, tags);
  return { minor: d.minor, major: d.major, latest: d.latest, stable: d.stable, majorBranch: d.majorBranch };
};

test('the newest release owns every moving ref', () => {
  assert.deepEqual(own('v5.1.0', ['v5.0.0', 'v5.0.1', 'v5.1.0']), {
    minor: '5.1', major: '5', latest: true, stable: true, majorBranch: 'stable-5',
  });
});

test('5.0.1 after 5.1.0 moves only 5.0', () => {
  assert.deepEqual(own('v5.0.1', ['v5.0.0', 'v5.0.1', 'v5.1.0']), {
    minor: '5.0', major: '', latest: false, stable: false, majorBranch: '',
  });
});

test('5.2.1 after 6.0.0 moves 5.2, 5 and stable-5 but not latest or stable', () => {
  assert.deepEqual(own('v5.2.1', ['v5.2.0', 'v5.2.1', 'v6.0.0']), {
    minor: '5.2', major: '5', latest: false, stable: false, majorBranch: 'stable-5',
  });
});

test('a release candidate owns nothing, even when it is the newest tag', () => {
  assert.deepEqual(own('v5.0.0-rc.2', ['v5.0.0-rc.1', 'v5.0.0-rc.2']), {
    minor: '', major: '', latest: false, stable: false, majorBranch: '',
  });
});

test('the first release of a new major owns everything; candidates do not count', () => {
  assert.deepEqual(own('v6.0.0', ['v5.9.9', 'v6.0.0-rc.1', 'v6.0.0']), {
    minor: '6.0', major: '6', latest: true, stable: true, majorBranch: 'stable-6',
  });
});

test('versions compare numerically, and the tag counts when the tag list lacks it', () => {
  assert.equal(decideRelease('v5.10.0', ['v5.9.0']).minor, '5.10');
  assert.equal(decideRelease('v5.9.0', ['v5.10.0']).major, '');
  assert.equal(decideRelease('v5.0.10', ['v5.0.9']).latest, true);
});

test('a tag that is not a release (v1.1.0-beta-01) in the pool is ignored, and owns nothing itself', () => {
  assert.deepEqual(own('v5.0.0', ['v1.1.0-beta-01', 'v5.0.0']), {
    minor: '5.0', major: '5', latest: true, stable: true, majorBranch: 'stable-5',
  });
  assert.deepEqual(own('v1.1.0-beta-01', ['v1.1.0-beta-01', 'v5.0.0']), {
    minor: '', major: '', latest: false, stable: false, majorBranch: '',
  });
});

test('re-running an older tag (v5.0.0 when v5.1.0 exists) owns only 5.0', () => {
  assert.deepEqual(own('v5.0.0', ['v5.0.0', 'v5.0.1', 'v5.1.0']), {
    minor: '', major: '', latest: false, stable: false, majorBranch: '',
  });
  assert.deepEqual(own('v5.0.0', ['v5.0.0', 'v5.1.0']), {
    minor: '5.0', major: '', latest: false, stable: false, majorBranch: '',
  });
});
