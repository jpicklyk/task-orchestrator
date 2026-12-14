import { describe, test } from 'node:test';
import { expect } from './expect.ts';
import { readFileSync } from 'node:fs';
import { apply, emptyState } from '../src/engine.ts';
import { validateDefinition } from '../src/definition.ts';
import type { Definition, Operation, Response, State } from '../src/types.ts';

const def: Definition = JSON.parse(readFileSync(new URL('../workflows/feature.json', import.meta.url), 'utf8'));
const LONG = 'AC 1: a posted entry always balances to zero across its lines.';

// Applies ops in order, keeping state, and returns the last response.
function drive(ops: Operation[], state: State = emptyState(), definition = def): Response {
  let last!: Response;
  for (const op of ops) {
    last = apply(definition, state, op);
    state = last.state;
  }
  return last;
}

const open: Operation = { op: 'enter', unit: 'u', workflow: 'feature', facts: { revision: 'r1' } };
const planned: Operation[] = [
  open,
  { op: 'submit', unit: 'u', actor: 'planner', evidence: [{ key: 'acceptance-criteria', text: LONG }] },
  { op: 'enter', unit: 'u' },
];
const tests = (revision: string): Operation => ({
  op: 'submit', unit: 'u', stage: 'build', actor: 'builder', facts: { revision },
  evidence: [{ key: 'tests', command: 'npm test', exitCode: 0 }],
});
const built: Operation[] = [
  ...planned,
  { op: 'submit', unit: 'u', actor: 'builder', evidence: [{ key: 'tests', command: 'npm test', exitCode: 0 }, { key: 'handoff', text: LONG }] },
  { op: 'enter', unit: 'u' },
];
const verdict = (actor: string, outcome: 'pass' | 'fail', findings?: string[]): Operation => ({
  op: 'submit', unit: 'u', stage: 'review', actor, evidence: [{ key: 'verdict', outcome, findings }],
});

describe('the gate', () => {
  test('the example definition is valid', () => {
    expect(validateDefinition(def)).toEqual([]);
  });

  test('entering a stage returns its skills, rules and checklist', () => {
    const r = drive(planned);
    expect(r.result!.stage).toBe('build');
    expect(r.result!.skills).toContain('task-orchestrator-engineering:implementation-standards');
    expect((r.result!.rules as any[])[0]).toEqual({ name: 'closure-notes', text: def.rules!['closure-notes'] });
    expect((r.result!.checklist as any[]).map((c) => [c.key, c.done])).toEqual([['tests', false], ['handoff', false]]);
  });

  test('a later stage is closed until the earlier ones hold', () => {
    const r = drive([open, { op: 'enter', unit: 'u', stage: 'review' }]);
    expect(r.error!.code).toBe('earlier_stage_open');
    expect(r.error!.missing!.map((m) => m.key)).toEqual(['acceptance-criteria', 'tests', 'handoff']);
  });

  test('a submission names what is still missing', () => {
    const r = drive([...planned, tests('r1')]);
    expect(r.result!.passed).toBe(false);
    expect(r.result!.missing).toEqual([{ stage: 'build', key: 'handoff', reason: 'not submitted' }]);
  });

  test('a stage takes no evidence until it has been entered', () => {
    const r = drive([open,
      { op: 'submit', unit: 'u', actor: 'p', evidence: [{ key: 'acceptance-criteria', text: LONG }] },
      tests('r1'),
    ]);
    expect(r.error!.code).toBe('not_entered');
  });

  test('bad evidence records nothing, not even the good part', () => {
    const before = drive(planned);
    const r = drive([{
      op: 'submit', unit: 'u', actor: 'builder', facts: { revision: 'r9' },
      evidence: [{ key: 'handoff', text: LONG }, { key: 'tests', command: 'npm test', exitCode: 1 }],
    }], before.state);
    expect(r.ok).toBe(false);
    expect(r.error!.missing).toEqual([{ stage: 'build', key: 'tests', reason: 'command failed with exit code 1' }]);
    expect(r.state).toEqual(before.state);
  });

  test('a moved revision makes test evidence stale and reopens the stage', () => {
    const passed = drive([...built]);
    const moved = drive([{ op: 'check', unit: 'u', checkpoint: 'before-finish', facts: { revision: 'r2' } }], passed.state);
    expect(moved.result!.allow).toBe(false);
    expect((moved.result!.missing as any[])[0].reason).toContain('stale: recorded at r1');
    expect(moved.state).toEqual(passed.state); // check never writes
  });
});

describe('review and rework', () => {
  test('whoever built it cannot review it, and a verdict needs a name', () => {
    expect(drive([...built, verdict('builder', 'pass')]).error!.missing![0].reason).toContain('someone else');
    const anonymous = drive([...built, { op: 'submit', unit: 'u', evidence: [{ key: 'verdict', outcome: 'pass' }] }]);
    expect(anonymous.error!.missing![0].reason).toContain('needs an actor');
  });

  test('a fail returns the unit to build, keeps history and counts the attempt', () => {
    const failed = drive([...built, verdict('rev', 'fail', ['rounding drifts'])]);
    expect(failed.result!.returnedTo).toBe('build');
    const unit = failed.state.units.u;
    expect(unit.current).toBe('build');
    expect(unit.attempts).toEqual({ build: 2, review: 2 });
    expect(unit.evidence.filter((e) => e.superseded).map((e) => e.key)).toEqual(['tests', 'handoff', 'verdict']);

    const again = drive([tests('r2'), { op: 'submit', unit: 'u', actor: 'builder', evidence: [{ key: 'handoff', text: LONG }] },
      { op: 'enter', unit: 'u' }, verdict('rev', 'pass'), { op: 'status', unit: 'u' }], failed.state);
    expect(again.result!.next).toBe('accept');
  });

  test('after a fail the same revision is never accepted again', () => {
    const failed = drive([...built, verdict('rev', 'fail', ['rounding drifts'])]);
    const same = drive([tests('r1')], failed.state);
    expect(same.error!.missing![0].reason).toContain('already failed a verdict');
    expect(drive([tests('r2')], failed.state).ok).toBe(true);
    // Fixed, then reverted to the failed content: still refused.
    expect(drive([tests('r2'), tests('r1')], failed.state).ok).toBe(false);
  });

  test('only the user approves, and approval never blocks finishing', () => {
    const reviewed: Operation[] = [...built, verdict('rev', 'pass'), { op: 'enter', unit: 'u' }];
    const agent = drive([...reviewed, { op: 'submit', unit: 'u', actor: 'rev', evidence: [{ key: 'acceptance', text: 'yes' }] }]);
    expect(agent.ok).toBe(false);
    expect(drive([...reviewed, { op: 'check', checkpoint: 'before-finish' }]).result!.allow).toBe(true);
    const done = drive([...reviewed, { op: 'submit', unit: 'u', actor: 'user', evidence: [{ key: 'acceptance', text: 'ship it' }] }]);
    expect(done.result!.complete).toBe(true);
    expect(done.events.map((e) => e.type)).toContain('complete');
  });

  test('before-merge wants everything through review', () => {
    expect(drive([...built, { op: 'check', checkpoint: 'before-merge' }]).result!.allow).toBe(false);
    expect(drive([...built, verdict('rev', 'pass'), { op: 'check', checkpoint: 'before-merge' }]).result!.allow).toBe(true);
  });
});

describe('traits', () => {
  test('a changed migration switches its trait on and reopens planning', () => {
    const r = drive([...built, { op: 'check', checkpoint: 'before-merge', facts: { changedFiles: ['db/migration/V2__x.sql'] } }]);
    expect((r.result!.missing as any[]).map((m) => m.key)).toContain('migration-assessment');
    const submitted = drive([...built, { ...verdict('rev', 'pass'), facts: { changedFiles: ['db/migration/V2__x.sql'] } }]);
    expect(submitted.error!.code).toBe('earlier_stage_open');
  });

  test('a later, narrower file list does not switch it off', () => {
    const r = drive([...planned,
      { op: 'enter', unit: 'u', facts: { changedFiles: ['a.sql'] } },
      { op: 'enter', unit: 'u', stage: 'plan', facts: { changedFiles: ['b.ts'] } },
    ]);
    expect(r.state.units.u.traits).toEqual(['needs-migration-review']);
    expect(r.state.units.u.facts.changedFiles).toEqual(['a.sql', 'b.ts']);
  });

  test('a requested trait adds its stage after review', () => {
    const r = drive([{ ...open, traits: ['needs-security-review'] }, { op: 'status', unit: 'u' }]);
    expect((r.result!.stages as any[]).map((s) => s.id)).toEqual(['plan', 'build', 'review', 'security', 'accept']);
  });

  test('duplicate evidence keys and unknown names are refused at load', () => {
    const clash = JSON.parse(JSON.stringify(def));
    clash.traits['needs-migration-review'].stages.plan.evidence[0].key = 'acceptance-criteria';
    expect(validateDefinition(clash)[0]).toContain('duplicate acceptance-criteria');
    const unknown = JSON.parse(JSON.stringify(def));
    unknown.workflows.feature.traits = ['nope'];
    expect(apply(unknown, emptyState(), open).error!.code).toBe('bad_definition');
  });
});

describe('skills, purity and odd input', () => {
  test('with enforceSkills a submission waits for the skills', () => {
    const strict = { ...def, enforceSkills: true };
    const submit: Operation = { op: 'submit', unit: 'u', actor: 'p', evidence: [{ key: 'acceptance-criteria', text: LONG }] };
    expect(drive([open, submit], emptyState(), strict).error!.code).toBe('skills_not_loaded');
    const loaded: Operation = { op: 'loaded', skills: ['task-orchestrator-engineering:planning-standards'] };
    expect(drive([open, loaded, submit], emptyState(), strict).result!.passed).toBe(true);
  });

  test('the same input gives the same output and the input state is not touched', () => {
    const state = drive(planned).state;
    const frozen = JSON.stringify(state);
    const op = { ...tests('r1'), at: '2026-01-01T00:00:00Z' };
    expect(apply(def, state, op)).toEqual(apply(def, state, op));
    expect(JSON.stringify(state)).toBe(frozen);
  });

  test('refusals, never throws', () => {
    for (const op of [null, {}, { op: 'fly' }, { op: 'enter' }, { op: 'submit', unit: 'x' }, { op: 'check', checkpoint: 'x' }]) {
      expect(apply(def, emptyState(), op as any).ok).toBe(false);
    }
    expect(drive([...planned, { op: 'submit', unit: 'u', evidence: [null as any] }]).ok).toBe(false);
  });

  test('a unit named like an Object member is just a unit', () => {
    const r = drive([{ op: 'enter', unit: '__proto__', workflow: 'quick-fix' }, { op: 'status', unit: '__proto__' }]);
    expect(r.result!.next).toBe('build');
  });

  test('an abandoned unit stops gating', () => {
    const r = drive([...planned, { op: 'abandon', unit: 'u', reason: 'dropped' }, { op: 'check', checkpoint: 'before-merge', unit: 'u' }]);
    expect(r.result!.allow).toBe(true);
  });
});

describe('refusals', () => {
  test('evidence sent to the wrong stage is told which stage it belongs to', () => {
    const d: any = { name: 'n', version: 1, workflows: { w: { stages: [
      { id: 'plan' }, { id: 'build', evidence: [{ key: 'handoff', kind: 'note', description: 'd' }] },
    ] } } };
    const opened = apply(d, emptyState(), { op: 'enter', unit: 'u', stage: 'plan' });
    const r = apply(d, opened.state, { op: 'submit', unit: 'u', evidence: [{ key: 'handoff', text: 'x' }] });
    expect(r.error!.missing![0].reason).toBe('handoff belongs to stage build, not plan: enter build first, or pass "stage":"build"');
  });
});

describe('checkpoints across units', () => {
  const side = (id: string): Operation => ({ op: 'enter', unit: id, workflow: def.workflows.feature ? 'feature' : 'quick-fix' });
  const merge: Operation = { op: 'check', checkpoint: 'before-merge' };

  test('opening another unit, or abandoning it, hides nothing', () => {
    const r = drive([...built, side('other'), merge]);
    expect(r.result!.allow).toBe(false);
    const dropped = drive([...built, side('other'), { op: 'abandon', unit: 'other', reason: 'x' }, merge]);
    expect(dropped.result!.unit).toBe('u');
    expect(dropped.result!.allow).toBe(false);
  });

  test('a finished unit still goes stale when a later unit records no bound evidence', () => {
    const done = drive([...built, verdict('rev', 'pass'), { op: 'enter', unit: 'u' },
      { op: 'submit', unit: 'u', actor: 'user', evidence: [{ key: 'acceptance', text: 'ship it' }] }]);
    expect(drive([merge], done.state).result!.allow).toBe(true);
    const moved = drive([{ ...merge, facts: { revision: 'r2' } }], done.state);
    expect(moved.result!.allow).toBe(false);
  });

  test('finishing wants a review that was never entered', () => {
    const r = drive([...built, { op: 'check', checkpoint: 'before-finish' }]);
    expect((r.result!.missing as any[]).map((m) => m.stage)).toContain('review');
    expect(drive([...planned.slice(0, 2), { op: 'check', checkpoint: 'before-handback' }]).result!.allow).toBe(true);
  });
});
