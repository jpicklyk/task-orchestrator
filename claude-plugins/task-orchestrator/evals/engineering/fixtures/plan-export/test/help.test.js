import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helpText } from '../src/help.js';

// the help is shown in the 200-character preview of the app launcher
test('help fits the launcher preview', () => {
  assert.ok(helpText().length <= 200);
});
