// Scope-boundary triage reads each item's closure record by note purpose (item 1afb07ed, T1-T4 of its task-scope):
// the key is the one its schema marks `purpose: closure-record`, else `session-tracking` (an unmarked declaration, or a
// failed schema read). Oracle: task-scope D1. The harness is retro-fake-runs.mjs.

import './hermetic-claude-config.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { retroConfig, withFixture, scopeFixture, writeRetroState, CLEAN_NOTE } from './retro-fake-runs.mjs';

const CFG = () => retroConfig({ mode: 'dispatch', boundary: 'scope' });
const clean2 = () => scopeFixture({ runs: 2, impl: [{ note: null }, { note: null }] });
const marked = (key) => [{ key, role: 'work', purpose: 'closure-record' }];
const FRICTION = CLEAN_NOTE.replace('Friction: None.', 'Friction: slow gate');

async function stopOnce(sf, schemas) {
  let out;
  await withFixture({ config: CFG(), runs: sf.runs, items: sf.items, notes: sf.notes, schemas }, async ({ sbx, stop, fake }) => {
    const session = `purpose-${randomUUID()}`;
    writeRetroState(sbx, session, { closes: sf.runIds });
    const res = await stop({ session_id: session });
    assert.equal(res.status, 0, res.stderr);
    out = {
      res,
      keys: fake.calls('notes_read', 'get').map((q) => q.body.key).sort(),
      schemaReads: fake.calls('items_read', 'schema').length,
      skipped: fake.won('retro-skipped').sort(),
      claimed: fake.won('retro-claim').sort(),
    };
  });
  return out;
}

function assertLowSignal(r, sf) {
  assert.deepEqual(r.res.json, {}, r.res.stdout);
  assert.deepEqual(r.skipped, [...sf.runIds].sort());
  assert.deepEqual(r.claimed, []);
}

test('T1: each item is read under the key its own schema marks closure-record, never session-tracking', async () => {
  const sf = clean2();
  const [a, b] = sf.implIds;
  sf.notes[a] = { 'closure-log': CLEAN_NOTE };
  sf.notes[b] = { 'wrap-up': CLEAN_NOTE };
  const r = await stopOnce(sf, { [a]: marked('closure-log'), [b]: marked('wrap-up') });
  assertLowSignal(r, sf);
  assert.deepEqual(r.keys, ['closure-log', 'wrap-up']);
  assert.equal(r.schemaReads, 2);
});

test('T2: a schema declaring session-tracking without a purpose is read there', async () => {
  const sf = clean2();
  const schemas = {};
  for (const id of sf.implIds) {
    sf.notes[id] = { 'session-tracking': CLEAN_NOTE };
    schemas[id] = [{ key: 'session-tracking', role: 'work' }];
  }
  const r = await stopOnce(sf, schemas);
  assertLowSignal(r, sf);
  assert.deepEqual(r.keys, ['session-tracking', 'session-tracking']);
  assert.equal(r.schemaReads, 2);
});

test('T3: a failed schema read falls back to session-tracking and the group is still triaged', async () => {
  const sf = clean2();
  for (const id of sf.implIds) sf.notes[id] = { 'session-tracking': CLEAN_NOTE };
  const r = await stopOnce(sf, {});
  assertLowSignal(r, sf);
  assert.deepEqual(r.keys, ['session-tracking', 'session-tracking']);
  assert.equal(r.schemaReads, 2);
});

test('T4: friction in the marked note is a signal, whatever a leftover session-tracking note says', async () => {
  const sf = clean2();
  const schemas = {};
  for (const id of sf.implIds) {
    sf.notes[id] = { 'closure-log': FRICTION, 'session-tracking': CLEAN_NOTE };
    schemas[id] = marked('closure-log');
  }
  const r = await stopOnce(sf, schemas);
  assert.equal(r.res.json?.decision, 'block', r.res.stdout);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.claimed, [...sf.runIds].sort());
  assert.deepEqual(r.keys, ['closure-log', 'closure-log']);
});
