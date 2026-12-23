// phase-guard blockerFor: the note-owner rule at both former call sites (the served schema and the context view),
// checked against one literal-oracle fixture. Expected values come from the old rule: owningSeat when a string,
// else seat when a string, else no owner.

import './hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockerFor } from '../phase-guard.mjs';
import { noteOwner } from '../lib/note-purpose.mjs';

const OWNERS = [
  { row: { owningSeat: 'implementer', seat: 'reviewer' }, owner: 'implementer' },
  { row: { owningSeat: null, seat: 'reviewer' }, owner: 'reviewer' },
  { row: { seat: 'reviewer' }, owner: 'reviewer' },
  { row: { owningSeat: null, seat: null }, owner: null },
  { row: {}, owner: null },
  { row: { owningSeat: 7, seat: 'planner' }, owner: 'planner' },
  { row: { owningSeat: null, seat: 'implementer' }, owner: 'implementer' }
];
const AGENT = 'task-orchestrator:implementer';
const keyed = OWNERS.map((o, i) => ({ key: `k${i + 1}`, role: 'work', ...o.row }));
const keys = keyed.map((n) => n.key);

test('T1: noteOwner gives the old rule for every row', () => {
  for (const { row, owner } of OWNERS) assert.equal(noteOwner(row), owner, JSON.stringify(row));
});

test('T2: served-schema path keeps exactly the notes the declared seat owns', () => {
  const schema = {
    seats: [{ name: 'implementer', phase: 'work' }, { name: 'reviewer', phase: 'review' }],
    notes: keyed
  };
  const gate = { itemId: 'i1', title: 't', role: 'work', gateStatus: { missing: [...keys] }, seats: schema.seats, schema: [] };
  const expected = keys.filter((_, i) => OWNERS[i].owner === 'implementer');
  assert.deepEqual(expected, ['k1', 'k7']);
  assert.deepEqual(blockerFor(gate, schema, AGENT).missing, expected);
});

test('T3: context-view path drops only a note owned by another declared seat', () => {
  const seats = [{ name: 'implementer', phase: 'work' }, { name: 'test-author', phase: 'work' }];
  const gate = {
    itemId: 'i2', title: 't', role: 'work',
    gateStatus: { missing: ['ka', 'kb', 'kc', 'kd'] },
    seats,
    schema: [
      { key: 'ka', seat: 'test-author' },
      { key: 'kb', seat: 'orchestrator' },
      { key: 'kc', seat: 'ghost' },
      { key: 'kd' }
    ]
  };
  assert.deepEqual(blockerFor(gate, null, AGENT).missing, ['kb', 'kc', 'kd']);
});

test('T4: a missingBySeat bucket decides, whatever the owners', () => {
  const seats = [{ name: 'implementer', phase: 'work' }];
  const gate = {
    itemId: 'i3', title: 't', role: 'work',
    gateStatus: { missing: ['a', 'b'], missingBySeat: { implementer: ['a'] } },
    seats,
    schema: [{ key: 'a', seat: 'reviewer' }, { key: 'b', seat: 'implementer' }]
  };
  assert.deepEqual(blockerFor(gate, null, AGENT).missing, ['a']);
});

test('T5: a queue-role gate blocks nothing', () => {
  const gate = { itemId: 'i4', title: 't', role: 'queue', gateStatus: { missing: ['a'] }, seats: [], schema: [] };
  assert.equal(blockerFor(gate, null, AGENT), null);
});
