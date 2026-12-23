// A config whose keys are all quoted ("extensions":, "claude-code":, "retrospective":, ...) must read the same
// facts through every consumer as the same config with plain keys. Oracle: the plain-key fixture's answer, and
// the literal values the fixture declares (never the implementation's output).

import './hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseRetrospectiveConfig } from '../retro-lib.mjs';
import { parseOrchestrationConfig, readClaudeCodeSection } from '../orchestration-lib.mjs';
import { locateConfig } from '../config-locator.mjs';
import { parseRootId } from '../config-sync.mjs';
import { isLifecycleFreeConfig } from '../lib/session-profile.mjs';
import { parseBaselines } from '../../scripts/lib/retro-metrics.mjs';

const body = (q) => `${q}project${q}:
  ${q}rootId${q}: abc-123
  ${q}name${q}: Demo
${q}extensions${q}:
  ${q}claude-code${q}:
    ${q}steering${q}: schema
    ${q}retrospective${q}:
      ${q}mode${q}: dispatch
      ${q}minItems${q}: 5
      ${q}boundary${q}: run
      ${q}baselines${q}:
        ${q}wave${q}:
          ${q}tokens${q}: 100
${q}work_item_schemas${q}:
  ${q}knowledge${q}:
    ${q}lifecycle${q}: none
`;

const PLAIN = body('');
const QUOTED = body('"');
const SINGLE = body("'");

const cases = [
  ['plain', PLAIN],
  ['double-quoted', QUOTED],
  ['single-quoted', SINGLE],
];

for (const [label, text] of cases) {
  test(`retrospective config reads through quoted keys (${label})`, () => {
    assert.deepEqual(parseRetrospectiveConfig(text), { mode: 'dispatch', minItems: 5, boundary: 'run' });
  });

  test(`steering mode reads through quoted keys (${label})`, () => {
    assert.deepEqual(parseOrchestrationConfig(text), { mode: 'schema', source: 'steering', planApproval: 'dispatch' });
  });

  test(`claude-code section lookup reads through quoted keys (${label})`, () => {
    const s = readClaudeCodeSection(text, 'retrospective');
    assert.ok(s, 'section found');
    assert.ok(s.lines.some((l) => l.includes('dispatch')));
  });

  test(`project facts read through quoted keys, through the locator and the rootId reader (${label})`, () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tocfg-quoted-')));
    try {
      mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
      writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), text);
      const home = join(dir, 'home');
      const found = locateConfig({ cwd: dir, env: { TASK_ORCHESTRATOR_HOME: home } });
      assert.equal(found.rootId, 'abc-123');
      assert.equal(found.name, 'Demo');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.equal(parseRootId(text), 'abc-123');
  });

  test(`lifecycle-free detection reads through quoted keys (${label})`, () => {
    assert.equal(isLifecycleFreeConfig(text), true);
  });

  test(`retrospective baselines read through quoted keys (${label})`, () => {
    assert.deepEqual(parseBaselines(text), { wave: { tokens: 100 } });
  });
}
