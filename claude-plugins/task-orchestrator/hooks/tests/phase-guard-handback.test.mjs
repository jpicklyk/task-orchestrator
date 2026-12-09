// Drives phase-guard.mjs as the PreToolUse hook of the host's SubagentHandback tool. A subagent that
// hands back has delivered its report before SubagentStop fires, so a stop block reaches nobody; the
// check has to answer the hand-back call itself. The payload shape is the one Claude Code sends
// (captured from a live session): session_id, agent_id, agent_type, hook_event_name, tool_name and
// tool_input.message. The gate is an in-process http stub, so the child is spawned asynchronously.

import './hermetic-claude-config.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { phaseGuardMarkerPath, writePhaseGuardMarker, readPhaseGuardMarker } from '../phase-guard-record.mjs';

const HOOK = fileURLToPath(new URL('../phase-guard.mjs', import.meta.url));
const ITEM = '4a468f6c-9434-4cbf-97e8-b6c546c1b112';
const AGENT = 'agent-1';
const REPORT = 'Done. See the diff.';

function withTmp(tempDir, fn) {
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  Object.assign(process.env, { TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir });
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** One work-phase item whose gate misses `missing`, and one seeded marker with `blocks` blocks spent. */
async function withGate({ missing, blocks }, fn) {
  const tempDir = mkdtempSync(join(tmpdir(), 'to-phase-guard-handback-'));
  const sessionId = `hb-${randomUUID()}`;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => {
      raw += d;
    });
    req.on('end', () => {
      const isContext = JSON.parse(raw || '{}').select === 'context';
      res.writeHead(isContext ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(isContext
        ? {
          ok: true,
          data: {
            item: { id: ITEM, title: 'Widget frobnicator', role: 'work' },
            gateStatus: { canAdvance: missing.length === 0, missing, violations: [] },
            seats: [{ name: 'implementer', phase: 'work' }],
            schema: [{ key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' }],
          },
        }
        : { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'no schema' } }));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const marker = withTmp(tempDir, () => phaseGuardMarkerPath(sessionId, AGENT));
  withTmp(tempDir, () => writePhaseGuardMarker(marker, { items: [ITEM], blocks }));

  const run = (event) => new Promise((done, fail) => {
    const env = { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, TASK_ORCHESTRATOR_HOME: join(tempDir, 'to-home-empty'), TASK_ORCHESTRATOR_CEILING: tempDir, TASK_ORCHESTRATOR_API_URL: `http://127.0.0.1:${server.address().port}` };
    delete env.AGENT_CONFIG_DIR;
    delete env.TASK_ORCHESTRATOR_MODE;
    const child = spawn(process.execPath, [HOOK], { env, cwd: tempDir });
    let stdout = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.on('error', fail);
    child.on('close', () => done(JSON.parse(stdout)));
    const common = { session_id: sessionId, agent_id: AGENT, agent_type: 'task-orchestrator:implementer', hook_event_name: event };
    child.stdin.end(JSON.stringify(event === 'PreToolUse' ? { ...common, tool_name: 'SubagentHandback', tool_input: { message: REPORT } } : common));
  });

  try {
    await fn({ run, markerExists: () => existsSync(marker), blocks: () => withTmp(tempDir, () => readPhaseGuardMarker(marker)).blocks });
  } finally {
    await new Promise((done) => server.close(done));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

test('a hand-back with a required note missing is denied, naming the note and the item', async () => {
  await withGate({ missing: ['implementation-notes'], blocks: 0 }, async ({ run, blocks }) => {
    const out = await run('PreToolUse');
    assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(out));
    const reason = out.hookSpecificOutput.permissionDecisionReason;
    assert.ok(reason.includes('implementation-notes'), reason);
    assert.ok(reason.includes(ITEM.slice(0, 8)), reason);
    assert.ok(reason.includes('notes_write'), reason);
    assert.ok(reason.includes('hand back again'), reason);
    assert.equal(blocks(), 1);
  });
});

test('past the block cap the hand-back goes through and the report tells the caller what is missing', async () => {
  await withGate({ missing: ['implementation-notes'], blocks: 2 }, async ({ run, markerExists }) => {
    const out = await run('PreToolUse');
    const hook = out.hookSpecificOutput;
    assert.equal(hook?.permissionDecision, undefined, JSON.stringify(out));
    assert.ok(hook.updatedInput.message.startsWith(`${REPORT}\n\n`), hook.updatedInput.message);
    assert.ok(hook.updatedInput.message.includes('implementation-notes'), hook.updatedInput.message);
    assert.ok(hook.updatedInput.message.includes(ITEM.slice(0, 8)), hook.updatedInput.message);
    assert.equal(markerExists(), false);
    assert.deepEqual(await run('SubagentStop'), {}, 'nothing left to block after the delivered hand-back');
  });
});

test('a hand-back with nothing missing passes untouched and leaves the stop nothing to check', async () => {
  await withGate({ missing: [], blocks: 0 }, async ({ run, markerExists }) => {
    assert.deepEqual(await run('PreToolUse'), {});
    assert.equal(markerExists(), false);
  });
});

test('a subagent that ends without a hand-back is still blocked at SubagentStop', async () => {
  await withGate({ missing: ['implementation-notes'], blocks: 0 }, async ({ run }) => {
    assert.equal((await run('SubagentStop')).decision, 'block');
  });
});

test('hooks-config.json runs phase-guard.mjs before the SubagentHandback tool', () => {
  const config = JSON.parse(readFileSync(new URL('../hooks-config.json', import.meta.url), 'utf8'));
  const groups = config.hooks.PreToolUse.filter((g) => g.matcher === 'SubagentHandback');
  assert.equal(groups.length, 1);
  assert.ok(groups[0].hooks.some((h) => h.command.includes('/hooks/phase-guard.mjs')), JSON.stringify(groups));
});
