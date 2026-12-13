import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('migration 002 drops legacy_notes', () => {
  assert.match(readFileSync(new URL('../db/migrations/002_drop_legacy_notes.sql', import.meta.url), 'utf8'), /DROP COLUMN legacy_notes/);
});
