import { test } from 'node:test';
import assert from 'node:assert/strict';
import { userPayload } from '../src/api.js';

test('the payload names the user', () => {
  assert.deepEqual(userPayload({ id: 1, name: 'ada' }), { id: 1, userName: 'ada' });
});
