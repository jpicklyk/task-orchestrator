import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEditor } from '../src/editor.js';

function ui() {
  const messages = [];
  return { messages, show: () => {}, status: (m) => messages.push(m) };
}

test('AC1: typed text is saved and the editor says so', async () => {
  const saved = [];
  const screen = ui();
  const editor = makeEditor({ save: async (id, text) => saved.push([id, text]) }, screen);
  editor.open({ id: 'n1', text: '' });
  await editor.type('hello');
  assert.deepEqual(saved, [['n1', 'hello']]);
  assert.deepEqual(screen.messages, ['Saved']);
});
test('AC2: a failed save names the note', async () => {
  const screen = ui();
  const editor = makeEditor({ save: async () => { throw new Error('offline'); } }, screen);
  editor.open({ id: 'n1', text: '' });
  await editor.type('hello');
  assert.deepEqual(screen.messages, ['Could not save note n1']);
});
