import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { openStore } from '../src/store.js';

test('a store reads back what was saved after it is opened again', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'meterbook-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = await openStore(dir);
  await store.saveMembers([{ code: 'M1' }]);
  await store.saveBill('2026-03', { cents: 900, usage: { M1: 4 } });

  const again = await openStore(dir);
  assert.deepEqual(await again.members(), [{ code: 'M1' }]);
  assert.deepEqual(await again.bill('2026-03'), { cents: 900, usage: { M1: 4 } });
  assert.equal(await again.bill('2026-04'), null);
  assert.equal(await again.closed('2026-03'), null);
});
