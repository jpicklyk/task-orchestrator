// skills/README.md is the index of the plugin's skills by class. Every skill folder appears in exactly one group,
// every listed name is a real skill folder, and the model-only groups carry `user-invocable: false`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILLS = fileURLToPath(new URL('../../skills/', import.meta.url));
const INDEX = readFileSync(join(SKILLS, 'README.md'), 'utf8');

const skillDirs = readdirSync(SKILLS, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(SKILLS, d.name, 'SKILL.md')))
  .map((d) => d.name)
  .sort();

function groups() {
  const out = new Map();
  let current = null;
  for (const line of INDEX.split(/\r?\n/)) {
    const h = /^## (.+)$/.exec(line);
    if (h) { current = h[1].trim(); out.set(current, []); continue; }
    const item = /^- `([^`]+)`\s*$/.exec(line);
    if (item && current) out.get(current).push(item[1]);
  }
  return out;
}

const frontmatter = (name) => {
  const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
  const end = text.indexOf('\n---', 3);
  return text.slice(0, end);
};

test('every skill folder is listed in exactly one group, and every listed name is a skill folder', () => {
  const listed = [...groups().values()].flat();
  for (const name of skillDirs) {
    assert.equal(listed.filter((n) => n === name).length, 1, `${name} is listed once in skills/README.md`);
  }
  for (const name of listed) assert.ok(skillDirs.includes(name), `${name} in skills/README.md is a skill folder`);
});

// Mechanics skills the entry-skills design makes model-only once their replacement lands:
// create-item when shape exists, session-retrospective when its hook nudge stops addressing the user.
const MODEL_ONLY_PENDING = new Set(['create-item', 'session-retrospective']);

test('mechanics and engineering skills are model-only', () => {
  const g = groups();
  for (const group of ['Mechanics skills', 'Engineering skills']) {
    assert.ok(g.has(group), `skills/README.md has a "${group}" group`);
    for (const name of g.get(group)) {
      if (MODEL_ONLY_PENDING.has(name)) continue;
      assert.match(frontmatter(name), /^user-invocable: false$/m, `${name} carries user-invocable: false`);
    }
  }
});

test('the pending model-only list names only skills that are still user-invocable', () => {
  for (const name of MODEL_ONLY_PENDING) {
    assert.doesNotMatch(frontmatter(name), /^user-invocable: false$/m, `${name} is model-only now: drop it from MODEL_ONLY_PENDING`);
  }
});
