// The built file as a host sees it: in a bare sandbox, from the command line, and behind the hooks.
import { after, describe, test } from 'node:test';
import { expect } from './expect.ts';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundle = join(root, 'dist', 'stage-kernel.js');
const adapter = join(root, 'adapter.mjs');
const workflow = join(root, 'workflows', 'feature.json');
const LONG = 'AC 1: a posted entry always balances to zero across its lines.';
const made: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sk-'));
  made.push(dir);
  return dir;
};
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// An empty home, so what the developer keeps under theirs cannot change a result.
const HOME = temp();
const environment = (env: Record<string, string> = {}) => ({ ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: '', ...env });

function node(args: string[], input = '', cwd?: string, env?: Record<string, string>) {
  const r = spawnSync(process.execPath, args, { input, cwd, encoding: 'utf8', env: environment(env) });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}

describe('bundle', () => {
  test('evaluates as a plain script with no require, process or import', () => {
    const sandbox: any = {};
    createContext(sandbox);
    runInContext(readFileSync(bundle, 'utf8'), sandbox);
    sandbox.def = readFileSync(workflow, 'utf8');
    const out = runInContext(
      `JSON.stringify(StageKernel.apply(JSON.parse(def), null, { op: 'enter', unit: 'u', workflow: 'quick-fix' }))`,
      sandbox,
    );
    expect(JSON.parse(out).result.stage).toBe('build');
  });

  test('copied alone to an empty folder, drives a unit from plan to accepted', () => {
    const dir = temp();
    copyFileSync(bundle, join(dir, 'stage-kernel.js'));
    copyFileSync(workflow, join(dir, 'w.json'));
    const run = (ops: unknown) => node(['stage-kernel.js', 'apply', '--def', 'w.json', '--state', 's.json'], JSON.stringify(ops), dir);
    const submit = (actor: string, ...evidence: object[]) => [{ op: 'submit', unit: 'u', actor, evidence }, { op: 'enter', unit: 'u' }];
    const r = run([
      { op: 'enter', unit: 'u', workflow: 'feature', facts: { revision: 'r1' } },
      ...submit('planner', { key: 'acceptance-criteria', text: LONG }),
      ...submit('builder', { key: 'tests', command: 'npm test', exitCode: 0 }, { key: 'handoff', text: LONG }),
      ...submit('reviewer', { key: 'verdict', outcome: 'pass' }),
      ...submit('user', { key: 'acceptance', text: 'accepted' }),
    ]);
    expect(r.code).toBe(0);
    expect(r.out.at(-1).result.complete).toBe(true);
    const refused = run({ op: 'enter', unit: 'other', workflow: 'nope' });
    expect(refused.code).toBe(1);
    expect(node(['stage-kernel.js'], '', dir).code).toBe(2);
    const pure = node(['stage-kernel.js', 'apply'],
      JSON.stringify({ definition: JSON.parse(readFileSync(workflow, 'utf8')), op: { op: 'enter', unit: 'p', workflow: 'feature' } }), dir);
    expect(pure.out.state.units.p.current).toBe('plan');
  });

  test('parallel writers do not lose each other', async () => {
    const dir = temp();
    const state = join(dir, 's.json');
    const children = Array.from({ length: 8 }, (_, i) =>
      spawn(process.execPath, [bundle, 'apply', '--def', workflow, '--state', state, '--op',
        JSON.stringify({ op: 'enter', unit: `u${i}`, workflow: 'quick-fix' })], { stdio: 'ignore' }));
    await Promise.all(children.map((c) => once(c, 'exit')));
    expect(Object.keys(JSON.parse(readFileSync(state, 'utf8')).units).length).toBe(8);
  });
});

describe('Claude Code adapter', () => {
  function project() {
    const dir = temp();
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...a]);
    git('init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    git('checkout', '-qb', 'work');
    mkdirSync(join(dir, '.stage-kernel'));
    copyFileSync(workflow, join(dir, '.stage-kernel', 'workflow.json'));
    const hook = (payload: object) => node([adapter, 'hook'], JSON.stringify({ cwd: dir, ...payload })).out;
    const op = (ops: object) => node([adapter, 'apply'], JSON.stringify(ops), dir).out;
    return { dir, git, hook, op };
  }
  const merge = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr merge 1 --squash' } };

  test('a same-size edit in the second the index was written is still seen', () => {
    const p = project();
    p.git('config', 'core.trustctime', 'false');
    p.git('config', 'core.checkStat', 'minimal');
    const file = join(p.dir, 'a.txt');
    const then = new Date('2020-01-01T00:00:00Z');
    utimesSync(file, then, then);
    p.git('update-index', '--refresh');
    utimesSync(join(p.dir, '.git', 'index'), then, then);
    writeFileSync(file, 'two\n'); // same size as "one", same mtime as the index entry
    utimesSync(file, then, then);
    p.op({ op: 'enter', unit: 'u', workflow: 'quick-fix' });
    p.op({ op: 'submit', unit: 'u', actor: 'b', evidence: [{ key: 'tests', command: 't', exitCode: 0 }] });
    p.git('commit', '-qam', 'the tested change');
    expect(p.hook(merge)).toEqual({});
  });

  test('only the user\'s own message records an approval', () => {
    const p = project();
    writeFileSync(join(p.dir, '.stage-kernel', 'workflow.json'), JSON.stringify({ name: 'a', version: 1,
      workflows: { f: { stages: [{ id: 'review', evidence: [{ key: 'acceptance', kind: 'approval', description: 'x' }] }] } } }));
    p.op({ op: 'enter', unit: 'u', workflow: 'f' });
    const forged = node([adapter, 'apply'], JSON.stringify({ op: 'submit', unit: 'u', actor: 'user', evidence: [{ key: 'acceptance', text: 'ok' }] }), p.dir);
    expect(forged.code).toBe(2);
    const merge = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr merge 1' } };
    expect(p.hook(merge).hookSpecificOutput.permissionDecision).toBe('deny');
    expect(p.hook({ hook_event_name: 'Stop' })).toEqual({}); // waiting on the user is not the agent's debt
    expect(p.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'do you accept this?' })).toEqual({});
    expect(p.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'accept u' }).hookSpecificOutput.additionalContext).toContain('recorded');
    expect(p.hook(merge)).toEqual({});
  });

  test('a folder with no workflow is left alone', () => {
    const r = node([adapter, 'hook'], JSON.stringify({ cwd: temp(), ...merge }));
    expect(r.out).toEqual({});
  });

  test('blocks finishing and merging until the evidence is in, then staleness returns', () => {
    const p = project();
    expect(p.hook({ hook_event_name: 'Stop' })).toEqual({}); // nothing opened yet
    p.op({ op: 'enter', unit: 'u', workflow: 'quick-fix' });
    const blocked = p.hook({ hook_event_name: 'Stop' });
    expect(blocked.decision).toBe('block');
    expect(blocked.reason).toContain('build/tests');
    expect(p.hook({ hook_event_name: 'Stop', stop_hook_active: true })).toEqual({});
    expect(p.hook(merge).hookSpecificOutput.permissionDecision).toBe('deny');

    writeFileSync(join(p.dir, 'a.txt'), 'two\n');
    p.op({ op: 'submit', unit: 'u', actor: 'b', evidence: [{ key: 'tests', command: 't', exitCode: 0 }] });
    expect(p.hook(merge)).toEqual({});
    p.git('commit', '-qam', 'the tested change'); // same tree, still fresh
    expect(p.hook(merge)).toEqual({});
    writeFileSync(join(p.dir, 'a.txt'), 'three\n'); // edited after testing
    expect(p.hook(merge).hookSpecificOutput.permissionDecisionReason).toContain('stale');
  });

  test('an ignored state folder, a subfolder and a worktree all see the same state', () => {
    const p = project();
    writeFileSync(join(p.dir, '.gitignore'), '.stage-kernel/\n.wt/\n');
    p.git('add', '.gitignore');
    p.git('commit', '-qm', 'ignore');
    p.op({ op: 'enter', unit: 'u', workflow: 'quick-fix' });
    mkdirSync(join(p.dir, 'sub'));
    const submitted = node([adapter, 'apply'], JSON.stringify({ op: 'submit', unit: 'u', actor: 'b',
      evidence: [{ key: 'tests', command: 't', exitCode: 0 }] }), join(p.dir, 'sub')).out;
    expect(submitted.ok).toBe(true);
    expect(p.hook(merge)).toEqual({});

    // The same merge run from a worktree with other content is judged by that worktree's files.
    const wt = join(p.dir, '.wt');
    p.git('worktree', 'add', '-q', '-b', 'other', wt);
    writeFileSync(join(wt, 'a.txt'), 'different\n');
    expect(p.hook({ ...merge, cwd: wt }).hookSpecificOutput.permissionDecisionReason).toContain('stale');
  });

  test('a plain git merge into main is judged by the branch coming in', () => {
    const p = project();
    writeFileSync(join(p.dir, '.gitignore'), '.stage-kernel/\n');
    writeFileSync(join(p.dir, 'a.txt'), 'two\n');
    p.git('add', '.');
    p.git('commit', '-qm', 'the change');
    p.op({ op: 'enter', unit: 'u', workflow: 'quick-fix' });
    const run = (command: string) => p.hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
    const denied = (command: string) => run(command).hookSpecificOutput?.permissionDecision === 'deny';

    // From the feature branch, moving to main in the same line.
    expect(denied('git switch -q main && git merge --squash -q work')).toBe(true);
    expect(denied('git switch -q main; git merge -m "a && b" work')).toBe(true);
    expect(denied('git merge main')).toBe(false); // bringing main into the branch
    expect(denied('git merge-base main work')).toBe(false);

    p.op({ op: 'submit', unit: 'u', actor: 'b', evidence: [{ key: 'tests', command: 't', exitCode: 0 }] });
    p.git('switch', '-q', 'main');
    expect(run('git merge --no-ff work')).toEqual({}); // main's own files are not what was tested
    expect(denied('git merge origin/main')).toBe(false);
    expect(denied('git merge --abort')).toBe(false);

    p.git('switch', '-qc', 'other');
    writeFileSync(join(p.dir, 'a.txt'), 'untested\n');
    p.git('commit', '-qam', 'untested');
    p.git('switch', '-q', 'main');
    expect(denied('git merge other')).toBe(true);
    expect(denied(`git -C "${p.dir}" merge --ff-only other`)).toBe(true);
    expect(denied('git merge work other')).toBe(true);
    expect(denied('git merge no-such-branch')).toBe(true); // fails closed
  });

  test('the merge gate fails closed when the state cannot be read', () => {
    const p = project();
    writeFileSync(join(p.dir, '.stage-kernel', 'state.json'), 'not json');
    expect(p.hook(merge).hookSpecificOutput.permissionDecision).toBe('deny');
  });

  test('a stopping subagent is asked only for its own seat\'s items', () => {
    const p = project();
    writeFileSync(join(p.dir, '.stage-kernel', 'workflow.json'), JSON.stringify({ name: 'n', version: 1, workflows: { w: { stages: [{ id: 'work', evidence: [
      { key: 'mine', kind: 'note', description: 'd', owner: 'implementer' },
      { key: 'theirs', kind: 'note', description: 'd', owner: 'orchestrator' },
    ] }] } } }));
    p.op({ op: 'enter', unit: 'u' });
    const stop = (agent_type: string) => p.hook({ hook_event_name: 'SubagentStop', agent_type }).reason as string | undefined;
    expect(stop('task-orchestrator:implementer')).toContain('work/mine');
    expect(stop('task-orchestrator:implementer')).not.toContain('work/theirs');
    expect(stop('general-purpose')).toBeUndefined(); // no seat, so the session's own stop is left to check
    expect(p.hook({ hook_event_name: 'Stop' }).reason).toContain('work/theirs');
  });

  test('a dispatched agent is told how to submit, down to a verdict\'s outcome', () => {
    const p = project();
    writeFileSync(join(p.dir, '.stage-kernel', 'workflow.json'), JSON.stringify({ name: 'n', version: 1, workflows: { w: { stages: [
      { id: 'work', evidence: [{ key: 'notes', kind: 'note', description: 'd' }] },
      { id: 'review', evidence: [{ key: 'review-checklist', kind: 'verdict', description: 'd', owner: 'reviewer' }] },
    ] } } }));
    const start = () => p.hook({ hook_event_name: 'SubagentStart', agent_type: 'general-purpose' });
    expect(start()).toEqual({}); // no unit open
    p.op({ op: 'enter', unit: 'u' });
    p.op({ op: 'submit', unit: 'u', actor: 'b', evidence: [{ key: 'notes', text: 'done' }] });
    const told = start().hookSpecificOutput.additionalContext; // work has passed, review not yet entered
    expect(told).toContain('review/review-checklist (actor "reviewer"): {"key":"review-checklist","outcome":"pass"');
    expect(told).toContain('"findings"');
    p.op({ op: 'enter', unit: 'u' });
    expect(p.hook({ hook_event_name: 'Stop' }).reason).toContain('"outcome":"pass"');
  });

  test('session start builds the workflow from config.yaml and says how to use it', () => {
    const p = project();
    rmSync(join(p.dir, '.stage-kernel'), { recursive: true });
    const start = () => p.hook({ hook_event_name: 'SessionStart', source: 'startup' });
    expect(start()).toEqual({}); // no config, nothing to say
    mkdirSync(join(p.dir, '.taskorchestrator'));
    writeFileSync(join(p.dir, '.taskorchestrator', 'config.yaml'),
      'work_item_schemas:\n  story:\n    notes:\n      - { key: notes, role: work, required: true, description: d }\n');
    p.git('add', '.');
    p.git('commit', '-qm', 'config');
    expect(start().hookSpecificOutput.additionalContext).toContain('- story:');
    expect(execFileSync('git', ['-C', p.dir, 'status', '--porcelain']).toString()).toBe('');

    writeFileSync(join(p.dir, 'op.json'), JSON.stringify({ op: 'enter', unit: 'u', workflow: 'story' }));
    expect(node([adapter, 'apply', 'op.json'], '', p.dir).out.ok).toBe(true);
    expect(start().hookSpecificOutput.additionalContext).toContain('Open units: u (story, next work)');

    const own = { name: 'mine', version: 1, workflows: { hand: { stages: [{ id: 'work' }] } } };
    writeFileSync(join(p.dir, '.stage-kernel', 'workflow.json'), JSON.stringify(own));
    start();
    expect(JSON.parse(readFileSync(join(p.dir, '.stage-kernel', 'workflow.json'), 'utf8')).name).toBe('mine');
  });

  test('enable, as the skill runs it, says what it found', () => {
    const p = project();
    const enable = () => spawnSync(process.execPath, [adapter, 'enable'], { cwd: p.dir, encoding: 'utf8', env: environment() }).stdout;
    expect(enable()).toContain('- feature:');
    rmSync(join(p.dir, '.stage-kernel'), { recursive: true });
    expect(enable()).toContain('Stage kernel is off');
  });

  const CONFIG = 'work_item_schemas:\n  story:\n    notes:\n      - { key: notes, role: work, required: true, description: d }\n';
  const configured = (dir: string) => {
    mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
    writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), CONFIG);
  };
  const repository = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main']);
    return dir;
  };
  const send = (cwd: string, payload: object, env?: Record<string, string>) =>
    node([adapter, 'hook'], JSON.stringify({ cwd, ...payload }), undefined, env).out;
  const startIn = (cwd: string, env?: Record<string, string>) => send(cwd, { hook_event_name: 'SessionStart' }, env);
  const on = (out: any) => out.hookSpecificOutput?.additionalContext.includes('- story:') === true;

  test('a config or workflow above the project does not turn the kernel on', () => {
    const outer = temp();
    const app = repository(join(outer, 'code', 'app'));
    configured(outer);
    expect(startIn(app)).toEqual({});
    expect(existsSync(join(outer, '.stage-kernel'))).toBe(false);

    const plain = join(outer, 'plain'); // outside a repository only the folder itself counts
    mkdirSync(plain);
    expect(startIn(plain)).toEqual({});
    expect(on(startIn(plain, { CLAUDE_PROJECT_DIR: outer }))).toBe(true); // and Claude Code's project folder

    // outer now holds a workflow; a unit open there blocks nothing in the repository below it.
    expect(node([adapter, 'apply'], JSON.stringify({ op: 'enter', unit: 'u', workflow: 'story' }), outer).out.ok).toBe(true);
    expect(send(outer, { hook_event_name: 'Stop' }).decision).toBe('block');
    expect(send(app, { hook_event_name: 'Stop' })).toEqual({});
    expect(send(app, merge)).toEqual({});
  });

  test('the home folder\'s config is never a project\'s', () => {
    const home = repository(temp()); // kept in git, as dotfiles often are
    const env = { HOME: home, USERPROFILE: home };
    const app = join(home, 'code', 'app');
    mkdirSync(app, { recursive: true });
    configured(home);
    expect(startIn(app, env)).toEqual({});
    expect(startIn(home, env)).toEqual({});
    expect(startIn(app, { ...env, CLAUDE_PROJECT_DIR: home })).toEqual({});
    expect(existsSync(join(home, '.stage-kernel'))).toBe(false);
  });

  test('a subfolder and a worktree elsewhere belong to the configured project', () => {
    const p = project();
    rmSync(join(p.dir, '.stage-kernel'), { recursive: true });
    configured(p.dir); // not committed, so the worktree holds no copy of it
    const sub = join(p.dir, 'a', 'b');
    mkdirSync(sub, { recursive: true });
    expect(on(startIn(sub))).toBe(true);
    expect(existsSync(join(p.dir, '.stage-kernel', 'workflow.json'))).toBe(true);

    const wt = join(temp(), 'wt');
    p.git('worktree', 'add', '-q', '-b', 'elsewhere', wt);
    expect(on(startIn(wt))).toBe(true);
    expect(node([adapter, 'apply'], JSON.stringify({ op: 'enter', unit: 'u', workflow: 'story' }), wt).out.ok).toBe(true);
    expect(startIn(p.dir).hookSpecificOutput.additionalContext).toContain('Open units: u (story');
  });

  test('with no unit open, a stop or a skill load does not hash the working copy', () => {
    const p = project();
    writeFileSync(join(p.dir, 'big.txt'), 'untracked\n');
    const blob = execFileSync('git', ['-C', p.dir, 'hash-object', 'big.txt'], { encoding: 'utf8' }).trim();
    const stored = () => spawnSync('git', ['-C', p.dir, 'cat-file', '-e', blob]).status === 0;
    const fire = () => {
      p.hook({ hook_event_name: 'Stop' });
      p.hook({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'x:y' } });
    };
    fire();
    expect(p.hook(merge)).toEqual({});
    expect(stored()).toBe(false);

    p.op({ op: 'enter', unit: 'u', workflow: 'quick-fix' });
    expect(stored()).toBe(true); // the agent's own ops still take the facts, so the probe sees a hash
  });

  test('records loaded skills and takes changed files from git', () => {
    const p = project();
    p.op({ op: 'enter', unit: 'u', workflow: 'feature' });
    p.hook({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'x:y' } });
    writeFileSync(join(p.dir, 'schema.sql'), 'create table t(a);\n'); // untracked counts
    const status = p.op([{ op: 'enter', unit: 'u' }, { op: 'status', unit: 'u' }]);
    expect(status[1].result.traits).toEqual(['needs-migration-review']);
    const state = JSON.parse(readFileSync(join(p.dir, '.stage-kernel', 'state.json'), 'utf8'));
    expect(state.units.u.loadedSkills).toEqual(['x:y']);
    expect(execFileSync('git', ['-C', p.dir, 'diff', '--cached', '--name-only']).toString()).toBe(''); // real index untouched
  });
});
