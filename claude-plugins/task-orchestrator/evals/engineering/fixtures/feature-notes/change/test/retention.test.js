import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeNotebook } from '../src/retention.js';

const DAY = 24 * 60 * 60 * 1000;

test('AC1: a tagged note expires after the days of its rule', () => {
  const book = makeNotebook();
  book.setRule('standup', 7);
  book.add('a', 0);
  book.tag('a', 'standup');
  assert.deepEqual(book.expired(6 * DAY), []);
  assert.deepEqual(book.expired(7 * DAY), ['a']);
});
test('AC2: an untagged note never expires', () => {
  const book = makeNotebook();
  book.setRule('standup', 7);
  book.add('b', 0);
  assert.deepEqual(book.expired(1000 * DAY), []);
});
