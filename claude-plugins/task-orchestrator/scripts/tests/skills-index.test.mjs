// Each plugin's skills/README.md is the index of its skills by class. Every skill folder appears in exactly one group,
// every listed name is a real skill folder, and the model-only groups carry `user-invocable: false`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGINS = {
  'task-orchestrator': { dir: fileURLToPath(new URL('../../skills/', import.meta.url)), modelOnlyGroup: 'Mechanics skills' },
  'task-orchestrator-engineering': {
    dir: fileURLToPath(new URL('../../../task-orchestrator-engineering/skills/', import.meta.url)),
    modelOnlyGroup: 'Engineering skills',
  },
};

const skillDirs = (dir) => readdirSync(dir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'SKILL.md')))
  .map((d) => d.name)
  .sort();

function groups(dir) {
  const out = new Map();
  let current = null;
  for (const line of readFileSync(join(dir, 'README.md'), 'utf8').split(/\r?\n/)) {
    const h = /^## (.+)$/.exec(line);
    if (h) { current = h[1].trim(); out.set(current, []); continue; }
    const item = /^- `([^`]+)`\s*$/.exec(line);
    if (item && current) out.get(current).push(item[1]);
  }
  return out;
}

const frontmatter = (dir, name) => {
  const text = readFileSync(join(dir, name, 'SKILL.md'), 'utf8');
  const end = text.indexOf('\n---', 3);
  return text.slice(0, end);
};

for (const [plugin, { dir }] of Object.entries(PLUGINS)) {
  test(`${plugin}: every skill folder is listed in exactly one group, and every listed name is a skill folder`, () => {
    const listed = [...groups(dir).values()].flat();
    const dirs = skillDirs(dir);
    for (const name of dirs) {
      assert.equal(listed.filter((n) => n === name).length, 1, `${name} is listed once in skills/README.md`);
    }
    for (const name of listed) assert.ok(dirs.includes(name), `${name} in skills/README.md is a skill folder`);
  });
}

// Mechanics skills the entry-skills design makes model-only once their replacement lands:
// session-retrospective when its hook nudge stops addressing the user.
const MODEL_ONLY_PENDING = new Set(['session-retrospective']);

test('mechanics and engineering skills are model-only', () => {
  for (const [plugin, { dir, modelOnlyGroup }] of Object.entries(PLUGINS)) {
    const g = groups(dir);
    assert.ok(g.has(modelOnlyGroup), `${plugin} skills/README.md has a "${modelOnlyGroup}" group`);
    for (const name of g.get(modelOnlyGroup)) {
      if (MODEL_ONLY_PENDING.has(name)) continue;
      assert.match(frontmatter(dir, name), /^user-invocable: false$/m, `${name} carries user-invocable: false`);
    }
  }
});

test('the pending model-only list names only skills that are still user-invocable', () => {
  for (const name of MODEL_ONLY_PENDING) {
    assert.doesNotMatch(frontmatter(PLUGINS['task-orchestrator'].dir, name), /^user-invocable: false$/m, `${name} is model-only now: drop it from MODEL_ONLY_PENDING`);
  }
});

test('a skill read only as a file is closed to the Skill tool, and a skill the model loads is open to it', () => {
  const { dir } = PLUGINS['task-orchestrator'];
  for (const name of ['review-proposals', 'review-retrospectives']) {
    assert.match(frontmatter(dir, name), /^disable-model-invocation: true$/m, `${name} is read as a file only`);
  }
  for (const name of ['manage-schemas', 'create-item']) {
    assert.doesNotMatch(frontmatter(dir, name), /^disable-model-invocation:/m, `${name} stays model-invocable`);
  }
});
