// The converter against a hand-written project, built in a throwaway folder.
import { after, describe, test } from 'node:test';
import { expect } from './expect.ts';
import { fixtureProject } from './project.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convert, convertProject, skillFinder } from '../tools/from-config.mjs';
import { apply, emptyState } from '../src/engine.ts';
import { validateDefinition } from '../src/definition.ts';

// An empty home, so the developer's own skills cannot change a result. This file runs in its own process.
const home = mkdtempSync(join(tmpdir(), 'sk-home-'));
process.env.HOME = process.env.USERPROFILE = home;

const project = fixtureProject();
after(() => [project, home].forEach((d) => rmSync(d, { recursive: true, force: true })));
const { definition, dropped } = convertProject(project);
const def = definition as any;
const LONG = 'AC 1: a posted entry always balances to zero across its lines.';

// The same config asking for independent seats.
const strictDef = convertProject(project, { enforceIndependence: true }).definition as any;

function session(definition = def) {
  let state = emptyState();
  return (op: any) => {
    const r = apply(definition, state, op);
    state = r.state;
    return r;
  };
}
const note = (actor: string, ...keys: string[]) => ({ op: 'submit', unit: 'u', actor, evidence: keys.map((key) => ({ key, text: LONG })) });
const enter = { op: 'enter', unit: 'u', facts: { revision: 'r1' } };

describe('a project\'s config', () => {
  test('converts to a valid definition with every type and trait', () => {
    expect(validateDefinition(def)).toEqual([]);
    expect(Object.keys(def.workflows)).toEqual(['feature-task', 'bug-fix', 'default']);
    expect(Object.keys(def.traits)).toContain('needs-test-author');
    expect(dropped).not.toContain('rule text not found: closure-notes');
  });

  test('a story carries its seats\' skills and rules, note guidance and the traits it may ask for', () => {
    const run = session();
    const plan = run({ ...enter, workflow: 'feature-task' }).result as any;
    expect(plan.stage).toBe('queue');
    expect(plan.checklist[0]).toMatchObject({ key: 'acceptance-criteria', owner: 'orchestrator', maxLength: 3000 });
    expect(plan.checklist[0].guidance).toContain('AC n');
    expect(plan.availableTraits.map((t: any) => t.name)).toContain('needs-security-review');
    run(note('orch', 'acceptance-criteria'));
    const work = run(enter).result as any;
    expect(work.skills).toContain('task-orchestrator-engineering:implementation-standards');
    expect(work.rules.find((r: any) => r.name === 'zero-warnings').text.length).toBeGreaterThan(20);
  });

  test('a bug fix with story-review runs a fail, a fix and a pass', () => {
    const run = session(strictDef);
    run({ ...enter, workflow: 'bug-fix', traits: ['story-review'] });
    run(note('orch', 'diagnosis'));
    run(enter);
    // The implementer is only held to its own note, not the orchestrator's.
    const owed = run({ op: 'check', checkpoint: 'before-finish', owner: 'implementer' }).result as any;
    expect(owed.missing.map((m: any) => m.key)).toEqual(['implementation-notes']);
    run(note('impl', 'implementation-notes'));
    run(note('orch', 'session-tracking'));
    run(enter);
    const verdict = (actor: string, outcome: string) => ({
      op: 'submit', unit: 'u', actor,
      evidence: [{ key: 'review-checklist', outcome, text: LONG, ...(outcome === 'fail' ? { findings: ['F1'] } : {}) }],
    });
    expect(run(verdict('impl', 'pass')).ok).toBe(false);
    expect((run(verdict('rev', 'fail')).result as any).returnedTo).toBe('work');
    expect(run(note('impl', 'implementation-notes')).ok).toBe(true); // notes are not tied to the revision
    run(note('orch', 'session-tracking'));
    run(enter);
    expect(run(verdict('rev', 'pass')).error!.missing![0].reason).toContain('already failed a verdict');
    run({ ...enter, stage: 'work', facts: { revision: 'r2' } });
    run(note('orch', 'session-tracking'));
    run({ ...enter, facts: { revision: 'r2' } });
    expect((run(verdict('rev', 'pass')).result as any).complete).toBe(true);
  });

  test('the blind test author may not be the implementer', () => {
    const run = session(strictDef);
    run({ ...enter, workflow: 'feature-task', traits: ['needs-test-author', 'planned', 'story-review'] });
    run(note('orch', 'acceptance-criteria'));
    run(note('plan', 'task-scope', 'test-plan'));
    run(enter);
    run(note('impl', 'implementation-notes'));
    expect(run(note('impl', 'test-manifest')).error!.missing![0].reason).toContain('someone else');
    expect(run(note('author', 'test-manifest')).ok).toBe(true);
    expect(run(note('author', 'test-manifest')).ok).toBe(true); // may revise its own
    expect(run(note('author', 'implementation-notes')).ok).toBe(false);
  });

  test('order and batching do not get round independence', () => {
    const run = session(strictDef);
    run({ ...enter, workflow: 'feature-task', traits: ['needs-test-author', 'planned', 'story-review'] });
    run(note('orch', 'acceptance-criteria'));
    run(note('plan', 'task-scope', 'test-plan'));
    run(enter);
    expect(run(note('impl', 'implementation-notes', 'test-manifest')).ok).toBe(false);
    expect(run(note('impl', 'test-manifest')).ok).toBe(true); // first to arrive takes the author's part
    expect(run(note('impl', 'implementation-notes')).error!.missing![0].reason).toContain('must be independent');
  });

  test('a trait that only picks a model is not offered', () => {
    expect(Object.keys(def.traits)).not.toContain('high-stakes');
    expect(dropped).toContain('trait (dispatch only): high-stakes');
  });
});

describe('skills the project does not have', () => {
  const config = { extensions: { 'stage-kernel': { enforceSkills: true } }, work_item_schemas: { story: {
    seats: [{ name: 'implementer', phase: 'work', skills: ['here', 'gone', 'plugin:method'] }],
    notes: [{ key: 'n', role: 'work', description: 'd', skill: 'gone' }],
  } } };

  test('are left out and reported, and the gate can still be turned on', () => {
    const out = convert(config, () => undefined, (name) => name !== 'gone');
    const d = out.definition as any;
    expect(d.workflows.story.stages[1].enter.skills).toEqual(['here', 'plugin:method']);
    expect(d.workflows.story.stages[1].evidence[0].skill).toBeUndefined();
    expect(d.missingSkills).toEqual(['gone']);
    expect(d.enforceSkills).toBe(true);
    expect(out.dropped).toContain('skill not found: gone');
  });

  test('plugin and built-in names are taken as present', () => {
    const found = skillFinder(project, project);
    expect(['house-style', 'security-review', 'plugin:method', 'no-such-skill'].map(found)).toEqual([true, true, true, false]);
  });
});

describe('user acceptance', () => {
  test('a note satisfied only by a decision becomes the user\'s approval', () => {
    const { definition } = convert({ work_item_schemas: { f: { notes: [{ key: 'acceptance', role: 'review', required: true,
      satisfied_by: { decision_class: 'acceptance' }, description: 'x' }] } } }, () => undefined);
    expect((definition as any).workflows.f.stages[2].evidence[0].kind).toBe('approval');
  });
});

describe('who reviews', () => {
  const config = (extensions: object) => ({ extensions, work_item_schemas: { f: { notes: [
    { key: 'review-checklist', role: 'review', required: true, seat: 'reviewer', purpose: 'findings-register', description: 'x' }] } } });
  const verdict = (extensions: object) => (convert(config(extensions), () => undefined).definition as any).workflows.f.stages[2].evidence[0];

  test('the builder may review unless the project asks for independence', () => {
    expect(verdict({}).independentOf).toBeUndefined();
    expect(verdict({}).onFail).toBe('work');
    expect(verdict({ 'stage-kernel': { enforceIndependence: true } }).independentOf).toEqual(['work']);
  });
});

describe('what each type is for', () => {
  test('comes from the comment on the type', () => {
    expect((def.workflows['feature-task'].description as string)).toContain('A story is built');
    expect(def.workflows.default.description).toBeUndefined();
  });
});

describe('independent review', () => {
  test('is requested on the reviewer\'s own item, without gating who submits', () => {
    const item = (def.traits['story-review'].stages.review.evidence as any[]).find((e) => e.key === 'review-checklist');
    expect(item.guidance).toContain('Independent review requested');
    expect(item.independentOf).toBeUndefined();
  });
});
