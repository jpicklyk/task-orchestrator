// Note purpose resolver (0015, P2a): resolution with and without `purpose`, the owner rule, the one-release
// fallback and its report line. Oracles: decision 0015 and the fixture schemas below.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NOTE_PURPOSES,
  LEGACY_PURPOSE_KEYS,
  LEGACY_LATE_CARRY_IN_RECORD,
  noteOwner,
  resolveNotePurposes,
  purposeKey,
  carryInRecordKeys,
  fallbackLine
} from '../lib/note-purpose.mjs';

const note = (key, extra = {}) => ({ key, role: 'work', required: true, ...extra });

test('vocabulary: the twelve values in order', () => {
  assert.deepEqual([...NOTE_PURPOSES], [
    'closure-record', 'dispatch-provenance', 'findings-register', 'finding-dispositions', 'fix-cycle-rulings',
    'test-plan', 'carry-in-dispositions', 'run-pointer', 'ship-record', 'goal', 'finding', 'ruling'
  ]);
});

test('NP9 (AC4): the list equals the server\'s NotePurpose wire values, in order', () => {
  const kt = readFileSync(new URL('../../../../current/src/main/kotlin/io/github/jpicklyk/mcptask/current/model/schema/NotePurpose.kt', import.meta.url), 'utf8');
  const wire = [...kt.matchAll(/^\s+[A-Z_]+\("([a-z-]+)"\)[,;]/gm)].map((m) => m[1]);
  assert.ok(wire.length > 0);
  assert.deepEqual([...NOTE_PURPOSES], wire);
});

test('NP1: notes marked with a purpose resolve by purpose, whatever their key', () => {
  const r = resolveNotePurposes([
    note('wrap-up', { purpose: 'closure-record' }),
    note('who-ran-it', { purpose: 'dispatch-provenance' }),
    note('verdicts', { purpose: 'findings-register', role: 'review' }),
    note('rulings', { purpose: 'fix-cycle-rulings', role: 'queue' }),
    note('where-run', { purpose: 'run-pointer' })
  ]);
  assert.equal(r.keys['closure-record'], 'wrap-up');
  assert.equal(r.keys['dispatch-provenance'], 'who-ran-it');
  assert.equal(r.keys['findings-register'], 'verdicts');
  assert.equal(r.keys['fix-cycle-rulings'], 'rulings');
  assert.equal(r.keys['run-pointer'], 'where-run');
  assert.deepEqual(r.fallbacks, []);
});

test('NP2: notes with no purpose resolve to the legacy keys and each is listed as a fallback', () => {
  const notes = Object.values(LEGACY_PURPOSE_KEYS).map((k) => note(k));
  const r = resolveNotePurposes(notes);
  for (const [purpose, key] of Object.entries(LEGACY_PURPOSE_KEYS)) assert.equal(r.keys[purpose], key, purpose);
  assert.deepEqual(r.fallbacks.map((f) => f.purpose).sort(), Object.keys(LEGACY_PURPOSE_KEYS).sort());
  assert.deepEqual(r.fallbacks.find((f) => f.purpose === 'closure-record'), { purpose: 'closure-record', key: 'session-tracking' });
});

test('NP3: a mixed schema reports only the purpose still read under its legacy key', () => {
  const r = resolveNotePurposes([
    note('wrap-up', { purpose: 'closure-record' }),
    note('delegation-metadata')
  ]);
  assert.equal(r.keys['closure-record'], 'wrap-up');
  assert.equal(r.keys['dispatch-provenance'], 'delegation-metadata');
  assert.deepEqual(r.fallbacks, [{ purpose: 'dispatch-provenance', key: 'delegation-metadata' }]);
});

test('NP4: a legacy key that carries another purpose is no fallback for the legacy purpose', () => {
  const r = resolveNotePurposes([note('session-tracking', { purpose: 'run-pointer' })]);
  assert.equal(r.keys['run-pointer'], 'session-tracking');
  assert.equal(r.keys['closure-record'], undefined);
  assert.deepEqual(r.fallbacks, []);
});

test('NP5: carry-in-dispositions splits by owner; with no orchestrator note the legacy late key stands, unreported', () => {
  const both = resolveNotePurposes([
    note('planner-record', { purpose: 'carry-in-dispositions', owningSeat: 'planner', role: 'queue' }),
    note('late-record', { purpose: 'carry-in-dispositions', owningSeat: 'orchestrator', role: 'queue' })
  ]);
  assert.equal(both.keys['carry-in-dispositions'], 'planner-record');
  assert.equal(both.lateCarryInRecord, 'late-record');
  const plannerOnly = resolveNotePurposes([note('planner-record', { purpose: 'carry-in-dispositions', seat: 'planner' })]);
  assert.equal(plannerOnly.lateCarryInRecord, LEGACY_LATE_CARRY_IN_RECORD);
  assert.deepEqual(plannerOnly.fallbacks, []);
  const orchestratorOnly = resolveNotePurposes([note('late-record', { purpose: 'carry-in-dispositions', owningSeat: 'orchestrator' })]);
  assert.equal(orchestratorOnly.keys['carry-in-dispositions'], undefined);
  assert.equal(orchestratorOnly.lateCarryInRecord, 'late-record');
});

test('NP6: purposeKey falls back to the legacy key without a map or an entry, and null for a purpose with no legacy key', () => {
  assert.equal(purposeKey(undefined, 'closure-record'), 'session-tracking');
  assert.equal(purposeKey({}, 'run-pointer'), 'run-pointers');
  assert.equal(purposeKey({ 'closure-record': 'wrap-up' }, 'closure-record'), 'wrap-up');
  assert.equal(purposeKey({ 'closure-record': 7 }, 'closure-record'), 'session-tracking');
  assert.equal(purposeKey([], 'closure-record'), 'session-tracking');
  assert.equal(purposeKey({}, 'goal'), null);
});

test('NP7: carryInRecordKeys holds every carry-in-dispositions key of any owner plus the legacy record key', () => {
  assert.deepEqual(carryInRecordKeys([]), ['carry-in-dispositions']);
  assert.deepEqual(
    carryInRecordKeys([note('a', { purpose: 'carry-in-dispositions', seat: 'planner' }), note('b', { purpose: 'carry-in-dispositions', owningSeat: 'orchestrator' }), note('c')]),
    ['a', 'b', 'carry-in-dispositions']
  );
  assert.deepEqual(carryInRecordKeys([note('carry-in-dispositions', { purpose: 'carry-in-dispositions' })]), ['carry-in-dispositions']);
});

test('NP8: fallbackLine names the type only, and is empty without fallbacks', () => {
  assert.equal(fallbackLine('feature-task', [{ purpose: 'closure-record', key: 'session-tracking' }]), 'note purpose fallback: feature-task');
  assert.equal(fallbackLine('feature-task', []), '');
  assert.equal(fallbackLine('feature-task', undefined), '');
});

test('never throws on a malformed schema', () => {
  for (const bad of [undefined, null, 'x', [null, 3, { nokey: 1 }], {}]) {
    const r = resolveNotePurposes(bad);
    assert.deepEqual(r.fallbacks, []);
    assert.equal(r.lateCarryInRecord, LEGACY_LATE_CARRY_IN_RECORD);
  }
  assert.equal(noteOwner(null), null);
  assert.equal(noteOwner({ owningSeat: 'x', seat: 'y' }), 'x');
  assert.equal(noteOwner({ owningSeat: null, seat: 'y' }), 'y');
});
