import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS } from '../src/commands.js';

test('the command set', () => {
  assert.deepEqual(COMMANDS.map((c) => c.name), ['add', 'list', 'remove']);
});
