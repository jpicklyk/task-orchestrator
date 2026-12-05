import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  loadPolicy, forClass, classNames, CLASS_ALIASES, canonicalClassName, mergeClassOverlay,
  tierPolicy, mergeTierOverride, renderTierBlock,
} from '../lib/dispatch-policy.mjs';
import { loadProjectOverlay, projectForClass, projectClasses } from '../lib/dispatch-overlay.mjs';
import { userConfigPath } from '../../hooks/config-locator.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(here, '..', '..');
const REPO = resolve(PLUGIN, '..', '..');
const CLI = join(PLUGIN, 'scripts', 'tier-policy.mjs');
const GENERATE = join(PLUGIN, '_fragments', 'generate.mjs');
const FRAGMENT = join(PLUGIN, '_fragments', 'tier-classification.md');
const REFS = join(PLUGIN, 'skills', 'manage-schemas', 'references');

const tmpDirs = [];
function tmp(prefix = 'dispatch-overlay-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}
process.on('exit', () => {
  for (const d of tmpDirs) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});

const norm = (s) => s.replace(/\r\n/g, '\n');
const clone = (o) => JSON.parse(JSON.stringify(o));

function env(home, ceiling) {
  const e = { ...process.env };
  delete e.AGENT_CONFIG_DIR;
  e.TASK_ORCHESTRATOR_HOME = home;
  e.TASK_ORCHESTRATOR_CEILING = ceiling;
  return e;
}

// A project with a project-scope config; overlay / legacy are written verbatim when given.
function makeProject({ overlay, legacy, config = true } = {}) {
  const root = tmp('overlay-proj-');
  const home = join(root, 'home');
  mkdirSync(home);
  const project = join(root, 'proj');
  const dir = join(project, '.taskorchestrator');
  mkdirSync(dir, { recursive: true });
  if (config) {
    writeFileSync(join(dir, 'config.yaml'), 'project:\n  rootId: 0f4099f8-9861-45a7-ad58-e29aad2651fd\n');
  }
  const put = (name, v) => {
    if (v !== undefined) writeFileSync(join(dir, name), typeof v === 'string' ? v : JSON.stringify(v));
  };
  put('dispatch-policy.json', overlay);
  put('tier-policy.json', legacy);
  return { root, home, project, dir, env: env(home, root) };
}

// A project whose only config is the user-scope one. The overlay sits beside that user config
// (dirname of userConfigPath), the one place a reader that ignores scope would look; the cwd
// project directory holds no overlay.
function makeUserScopeProject(overlay) {
  const p = makeProject({ config: false });
  const uc = userConfigPath(p.env);
  mkdirSync(dirname(uc), { recursive: true });
  writeFileSync(uc, 'name: overlay-test-user\n');
  writeFileSync(join(dirname(uc), 'dispatch-policy.json'), JSON.stringify(overlay));
  return p;
}

function runCli(p, args = []) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: p.project, env: p.env, encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const policy = () => loadPolicy();

describe('S1 orchestrator class and the coordinator alias', () => {
  test('forClass(orchestrator) is opus/medium; coordinator resolves to the same entry', () => {
    const o = forClass('orchestrator');
    assert.equal(o.model, 'opus');
    assert.equal(o.effort, 'medium');
    assert.deepEqual(forClass('coordinator'), o);
  });
});

describe('S2 class names', () => {
  test('14 classes, orchestrator present, coordinator absent', () => {
    const names = classNames();
    assert.equal(names.length, 14);
    assert.ok(names.includes('orchestrator'));
    assert.ok(!names.includes('coordinator'));
  });
});

describe('S3 alias table and prototype keys', () => {
  test('CLASS_ALIASES is frozen and exactly coordinator -> orchestrator', () => {
    assert.ok(Object.isFrozen(CLASS_ALIASES));
    assert.deepEqual({ ...CLASS_ALIASES }, { coordinator: 'orchestrator' });
    assert.equal(canonicalClassName('coordinator'), 'orchestrator');
    assert.equal(canonicalClassName('review'), 'review');
  });

  for (const name of ['toString', 'constructor', '__proto__']) {
    test(`${name} is not an alias and is an unknown class`, () => {
      assert.equal(canonicalClassName(name), name);
      assert.throws(() => forClass(name), /unknown dispatch class/);
    });
  }
});

describe('S4 mergeClassOverlay field-wise merge', () => {
  test('a model-only overlay changes only that field of that class; inputs untouched', () => {
    const pol = policy();
    const ov = { review: { model: 'sonnet' } };
    const polBefore = clone(pol);
    const ovBefore = clone(ov);
    const out = mergeClassOverlay(pol, ov);
    assert.equal(out.review.model, 'sonnet');
    assert.equal(out.review.effort, 'high');
    assert.equal(out.review.use, pol.classes.review.use);
    for (const k of Object.keys(pol.classes)) {
      if (k !== 'review') assert.deepEqual(out[k], pol.classes[k], k);
    }
    assert.equal(Object.keys(out).length, 14);
    assert.deepEqual(pol, polBefore);
    assert.deepEqual(ov, ovBefore);
  });

  test('an effort-only overlay keeps the plugin model', () => {
    const out = mergeClassOverlay(policy(), { implementation: { effort: 'max' } });
    assert.equal(out.implementation.effort, 'max');
    assert.equal(out.implementation.model, 'sonnet');
  });
});

describe('S5 coordinator key in an overlay', () => {
  test('lands on orchestrator and keeps the plugin model', () => {
    const out = mergeClassOverlay(policy(), { coordinator: { effort: 'high' } });
    assert.equal(out.orchestrator.effort, 'high');
    assert.equal(out.orchestrator.model, 'opus');
    assert.equal(out.coordinator, undefined);
  });

  test('both keys is an error naming both, in either order', () => {
    for (const ov of [
      { coordinator: { effort: 'high' }, orchestrator: { effort: 'low' } },
      { orchestrator: { effort: 'low' }, coordinator: { effort: 'high' } },
    ]) {
      assert.throws(
        () => mergeClassOverlay(policy(), ov, 'x.json'),
        (e) => /coordinator/.test(e.message) && /orchestrator/.test(e.message),
      );
    }
  });
});

describe('S6 mergeClassOverlay validation', () => {
  const cases = [
    ['unknown class', { nope: { model: 'sonnet' } }, 'classes.nope'],
    ['prototype name toString', { toString: { model: 'sonnet' } }, 'classes.toString'],
    ['__proto__ own key', JSON.parse('{"__proto__":{"model":"sonnet"}}'), 'classes.__proto__'],
    ['wrong case', { Review: { model: 'sonnet' } }, 'classes.Review'],
    ['model not in policy', { review: { model: 'gpt' } }, 'classes.review.model'],
    ['effort not a level', { review: { effort: 'huge' } }, 'classes.review.effort'],
    ['use is not overridable', { review: { use: 'x' } }, 'classes.review.use'],
    ['unknown field', { review: { x: 1 } }, 'classes.review.x'],
    ['empty entry', { review: {} }, 'classes.review'],
  ];
  for (const [label, ov, path] of cases) {
    test(`${label}: error names the source and ${path}`, () => {
      assert.throws(
        () => mergeClassOverlay(policy(), ov, 'proj-overlay.json'),
        (e) => e.message.includes('proj-overlay.json') && e.message.includes(path),
      );
    });
  }

  for (const [label, ov] of [['array', []], ['null', null]]) {
    test(`classes as ${label} is rejected naming classes`, () => {
      assert.throws(
        () => mergeClassOverlay(policy(), ov, 'proj-overlay.json'),
        (e) => e.message.includes('proj-overlay.json') && e.message.includes('classes'),
      );
    });
  }

  test('the default source label is named in the error', () => {
    assert.throws(
      () => mergeClassOverlay(policy(), { nope: { model: 'sonnet' } }),
      /dispatch overlay overlay: classes\.nope/,
    );
  });
});

describe('S7 projectForClass', () => {
  test('overlay null equals forClass for all 14 classes', () => {
    for (const n of classNames()) assert.deepEqual(projectForClass(n, { overlay: null }), forClass(n), n);
  });

  test('overlay classes change only the named field of the named class', () => {
    const ov = { classes: { review: { effort: 'low' } } };
    const r = projectForClass('review', { overlay: ov });
    assert.equal(r.effort, 'low');
    assert.equal(r.model, forClass('review').model);
    assert.deepEqual(projectForClass('implementation', { overlay: ov }), forClass('implementation'));
  });

  test('an empty overlay document is the plugin policy', () => {
    assert.deepEqual(projectForClass('review', { overlay: {} }), forClass('review'));
  });

  test('coordinator name resolves through the overlay to orchestrator', () => {
    const ov = { classes: { coordinator: { effort: 'high' } } };
    assert.equal(projectForClass('orchestrator', { overlay: ov }).effort, 'high');
    assert.equal(projectForClass('coordinator', { overlay: ov }).effort, 'high');
  });

  test('an unknown class still throws', () => {
    assert.throws(() => projectForClass('toString', { overlay: null }), /unknown dispatch class/);
  });

  test('located from cwd: a project without an overlay file gives the plugin policy', () => {
    const p = makeProject();
    assert.deepEqual(projectForClass('review', { cwd: p.project, env: p.env }), forClass('review'));
  });

  test('located from cwd: the project overlay file applies', () => {
    const p = makeProject({ overlay: { classes: { review: { effort: 'low' } } } });
    assert.equal(projectForClass('review', { cwd: p.project, env: p.env }).effort, 'low');
  });
});

describe('S8 loadProjectOverlay', () => {
  test('no file: everything null, no warnings', () => {
    const p = makeProject();
    const o = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.equal(o.file, null);
    assert.equal(o.classes, null);
    assert.equal(o.tiers, null);
    assert.deepEqual(o.warnings, []);
  });

  test('valid file: classes and the file path', () => {
    const p = makeProject({ overlay: { classes: { review: { model: 'sonnet' } } } });
    const o = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.deepEqual(o.classes, { review: { model: 'sonnet' } });
    assert.equal(basename(o.file), 'dispatch-policy.json');
    assert.equal(basename(dirname(o.file)), '.taskorchestrator');
    assert.equal(o.tiers, null);
  });

  test('bad JSON names the file', () => {
    const p = makeProject({ overlay: '{' });
    assert.throws(
      () => loadProjectOverlay({ cwd: p.project, env: p.env }),
      (e) => /not valid JSON/.test(e.message) && e.message.includes('dispatch-policy.json'),
    );
  });

  test('an array is not an object', () => {
    const p = makeProject({ overlay: '[]' });
    assert.throws(() => loadProjectOverlay({ cwd: p.project, env: p.env }), /not an object/);
  });

  test('null is not an object', () => {
    const p = makeProject({ overlay: 'null' });
    assert.throws(() => loadProjectOverlay({ cwd: p.project, env: p.env }), /not an object/);
  });

  test('another top-level key is named', () => {
    const p = makeProject({ overlay: { foo: 1 } });
    assert.throws(() => loadProjectOverlay({ cwd: p.project, env: p.env }), /foo is an unknown key/);
  });

  test('tiers must be an object', () => {
    const p = makeProject({ overlay: { tiers: [] } });
    assert.throws(() => loadProjectOverlay({ cwd: p.project, env: p.env }), /tiers is not an object/);
  });

  test('an empty object is a valid overlay with no classes and no tiers', () => {
    const p = makeProject({ overlay: {} });
    const o = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.equal(o.classes, null);
    assert.equal(o.tiers, null);
  });

  test('user-scope config only: an overlay file beside the user config is not read', () => {
    const p = makeUserScopeProject({ classes: { review: { effort: 'low' } } });
    const o = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.equal(o.file, null);
    assert.equal(o.classes, null);
  });

  test('replay: a file deleted between calls is gone on the second call', () => {
    const p = makeProject({ overlay: { classes: { review: { model: 'sonnet' } } } });
    assert.ok(loadProjectOverlay({ cwd: p.project, env: p.env }).classes);
    rmSync(join(p.dir, 'dispatch-policy.json'));
    const again = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.equal(again.file, null);
    assert.equal(again.classes, null);
  });

  test('replay: an edit between calls is seen on the second call', () => {
    const p = makeProject({ overlay: { classes: { review: { effort: 'low' } } } });
    assert.equal(loadProjectOverlay({ cwd: p.project, env: p.env }).classes.review.effort, 'low');
    writeFileSync(join(p.dir, 'dispatch-policy.json'), JSON.stringify({ classes: { review: { effort: 'max' } } }));
    assert.equal(loadProjectOverlay({ cwd: p.project, env: p.env }).classes.review.effort, 'max');
  });
});

describe('S8b legacy tier-policy.json through loadProjectOverlay', () => {
  test('legacy alone supplies tiers, names itself as source, and warns naming both files', () => {
    const p = makeProject({ legacy: { thresholds: { directMaxFiles: 3 } } });
    const o = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.deepEqual(o.tiers, { thresholds: { directMaxFiles: 3 } });
    assert.equal(basename(o.tiersSource), 'tier-policy.json');
    assert.equal(o.warnings.length, 1);
    assert.ok(o.warnings[0].includes('tier-policy.json') && o.warnings[0].includes('dispatch-policy.json'), o.warnings[0]);
  });

  test('overlay tiers win; legacy is not merged and a warning says it is ignored', () => {
    const p = makeProject({
      overlay: { tiers: { thresholds: { directMaxFiles: 4 } } },
      legacy: { thresholds: { delegatedMaxFiles: 9 } },
    });
    const o = loadProjectOverlay({ cwd: p.project, env: p.env });
    assert.deepEqual(o.tiers, { thresholds: { directMaxFiles: 4 } });
    assert.equal(basename(o.tiersSource), 'dispatch-policy.json');
    assert.ok(o.warnings.some((w) => w.includes('tier-policy.json')), o.warnings.join('|'));
  });
});

describe('S9-S12 tier-policy CLI', () => {
  const merged = (t) => renderTierBlock(mergeTierOverride(clone(tierPolicy()), t));

  test('S9 legacy alone applies, exit 0, stderr deprecation names both files', () => {
    const t = { thresholds: { directMaxFiles: 3 } };
    const p = makeProject({ legacy: t });
    const r = runCli(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, merged(t));
    assert.ok(r.stderr.includes('tier-policy.json'), r.stderr);
    assert.ok(r.stderr.includes('dispatch-policy.json'), r.stderr);
  });

  test('S10 overlay tiers win over legacy; stderr names the ignored legacy file', () => {
    const p = makeProject({
      overlay: { tiers: { thresholds: { directMaxFiles: 4 } } },
      legacy: { thresholds: { directMaxFiles: 3 } },
    });
    const r = runCli(p);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('| 1-4 files,'), r.stdout);
    assert.ok(!r.stdout.includes('| 1-3 files,'), r.stdout);
    assert.ok(r.stderr.includes('tier-policy.json'), r.stderr);
  });

  test('S11a overlay with classes only leaves the legacy file in force', () => {
    const p = makeProject({
      overlay: { classes: { review: { effort: 'low' } } },
      legacy: { thresholds: { directMaxFiles: 3 } },
    });
    const r = runCli(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, merged({ thresholds: { directMaxFiles: 3 } }));
  });

  test('S11b overlay tiers alone applies with an empty stderr', () => {
    const t = { thresholds: { directMaxFiles: 4 } };
    const p = makeProject({ overlay: { tiers: t } });
    const r = runCli(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, merged(t));
    assert.equal(r.stderr, '');
  });

  test('S12 no overlay and no legacy: stdout is the fragment, stderr empty', () => {
    const p = makeProject();
    const r = runCli(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, norm(readFileSync(FRAGMENT, 'utf8')));
    assert.equal(r.stderr, '');
  });

  test('S12b user-scope config only: overlay file beside the user config is ignored, stderr empty', () => {
    const p = makeUserScopeProject({ tiers: { thresholds: { directMaxFiles: 4 } } });
    const r = runCli(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, norm(readFileSync(FRAGMENT, 'utf8')));
    assert.equal(r.stderr, '');
  });

  test('a malformed overlay fails the CLI naming the file', () => {
    const p = makeProject({ overlay: { foo: 1 } });
    const r = runCli(p);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.ok(r.stderr.includes('dispatch-policy.json'), r.stderr);
    assert.ok(r.stderr.includes('foo'), r.stderr);
  });
});

describe('S13 generate.mjs ignores the project overlay', () => {
  test('--check exits 0 on the real tree', () => {
    const r = spawnSync(process.execPath, [GENERATE, '--check'], { cwd: REPO, encoding: 'utf8' });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  });

  test('write mode in a tree with an overlay (classes and tiers) changes nothing', () => {
    const root = tmp('overlay-gen-');
    const plug = 'claude-plugins/task-orchestrator';
    const rel = (p) => join(root, p);
    const CONSUMERS = [
      `${plug}/skills/orchestrate/SKILL.md`,
      '.claude/skills/implement/SKILL.md',
      `${plug}/skills/model-effort/SKILL.md`,
    ];
    mkdirSync(rel(`${plug}/scripts`), { recursive: true });
    mkdirSync(rel(`${plug}/hooks`), { recursive: true });
    cpSync(join(PLUGIN, 'dispatch-policy.json'), rel(`${plug}/dispatch-policy.json`));
    cpSync(join(PLUGIN, '_fragments'), rel(`${plug}/_fragments`), { recursive: true });
    cpSync(join(PLUGIN, 'scripts', 'lib'), rel(`${plug}/scripts/lib`), { recursive: true });
    cpSync(CLI, rel(`${plug}/scripts/tier-policy.mjs`));
    cpSync(join(PLUGIN, 'hooks', 'config-locator.mjs'), rel(`${plug}/hooks/config-locator.mjs`));
    for (const c of CONSUMERS) {
      mkdirSync(dirname(rel(c)), { recursive: true });
      cpSync(join(REPO, c), rel(c));
    }
    mkdirSync(rel('.taskorchestrator'), { recursive: true });
    writeFileSync(rel('.taskorchestrator/config.yaml'), 'project:\n  rootId: 0f4099f8-9861-45a7-ad58-e29aad2651fd\n');
    writeFileSync(rel('.taskorchestrator/dispatch-policy.json'), JSON.stringify({
      classes: { review: { effort: 'low' } },
      tiers: { thresholds: { directMaxFiles: 4 } },
    }));
    const home = join(root, 'home');
    mkdirSync(home);
    const files = [`${plug}/_fragments/tier-classification.md`, ...CONSUMERS];
    const before = files.map((f) => readFileSync(rel(f)));
    const gen = (...args) => spawnSync(process.execPath, [rel(`${plug}/_fragments/generate.mjs`), ...args], {
      cwd: root, env: env(home, root), encoding: 'utf8',
    });
    const w = gen();
    assert.equal(w.status, 0, `${w.stdout}\n${w.stderr}`);
    files.forEach((f, i) => assert.ok(readFileSync(rel(f)).equals(before[i]), `${f} unchanged`));
    const c = gen('--check');
    assert.equal(c.status, 0, `${c.stdout}\n${c.stderr}`);
  });
});

describe('S14 callers read the overlay (child process, cwd = project)', () => {
  const url = (...p) => pathToFileURL(join(PLUGIN, ...p)).href;
  function probe(p) {
    const script = join(p.root, 'probe.mjs');
    writeFileSync(script, [
      `import { launchProfile } from ${JSON.stringify(url('scripts', 'coordinator-tiers.mjs'))};`,
      `import { iterationDispatch } from ${JSON.stringify(url('scripts', 'ralph-lib.mjs'))};`,
      `import { resolveDispatch, EXTRACTOR_CLASS } from ${JSON.stringify(url('scripts', 'run-planner-lib.mjs'))};`,
      `import { projectForClass } from ${JSON.stringify(url('scripts', 'lib', 'dispatch-overlay.mjs'))};`,
      'const out = {',
      '  launch: launchProfile(1),',
      '  iteration: iterationDispatch({}),',
      // The run-inserted extractor is the planner's one class-dispatched stage (decision 0024: seats declare theirs).
      "  extractor: resolveDispatch({}, 'declarations-extractor', 'work', { base: projectForClass(EXTRACTOR_CLASS) }),",
      '};',
      'process.stdout.write(JSON.stringify(out));',
    ].join('\n'));
    const r = spawnSync(process.execPath, [script], { cwd: p.project, env: p.env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }

  test('overlay values reach launchProfile, iterationDispatch and resolveDispatch', () => {
    const p = makeProject({
      overlay: {
        classes: {
          orchestrator: { effort: 'high' }, implementation: { model: 'opus' }, extraction: { effort: 'high' },
        },
      },
    });
    const out = probe(p);
    assert.equal(out.launch.startSession.effort, 'high');
    assert.equal(out.iteration.model, 'opus');
    assert.equal(out.extractor.effort, 'high');
  });

  test('control: without an overlay the same calls return the plugin values', () => {
    const p = makeProject();
    const out = probe(p);
    assert.equal(out.launch.startSession.effort, forClass('orchestrator').effort);
    assert.equal(out.iteration.model, forClass('implementation').model);
    assert.equal(out.extractor.effort, forClass('extraction').effort);
    assert.equal(out.extractor.model, forClass('extraction').model);
  });
});

describe('S16 projectClasses', () => {
  test('null overlay: a deep copy of the plugin classes', () => {
    const got = projectClasses({ overlay: null });
    assert.deepEqual(got, loadPolicy().classes);
    got.review.model = 'mutated';
    assert.notEqual(loadPolicy().classes.review.model, 'mutated');
  });

  test('a review model overlay changes only that field', () => {
    const got = projectClasses({ overlay: { file: 'x.json', classes: { review: { model: 'sonnet' } } } });
    const base = loadPolicy().classes;
    assert.equal(got.review.model, 'sonnet');
    assert.equal(got.review.effort, base.review.effort);
    assert.equal(got.review.use, base.review.use);
    for (const k of Object.keys(base)) if (k !== 'review') assert.deepEqual(got[k], base[k]);
  });

  test('the coordinator alias lands on orchestrator and no coordinator key appears', () => {
    const got = projectClasses({ overlay: { classes: { coordinator: { effort: 'high' } } } });
    assert.equal(got.orchestrator.effort, 'high');
    assert.ok(!('coordinator' in got));
  });
});

describe('S17 run-planner dispatch-classes CLI', () => {
  const PLANNER = join(PLUGIN, 'scripts', 'run-planner.mjs');
  const dc = (p, args = []) => {
    const r = spawnSync(process.execPath, [PLANNER, 'dispatch-classes', ...args], { cwd: p.project, env: p.env, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  test('overlay applied: review.model sonnet, everything else the plugin value', () => {
    const p = makeProject({ overlay: { classes: { review: { model: 'sonnet' } } } });
    const r = dc(p);
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    const base = loadPolicy().classes;
    assert.equal(got.review.model, 'sonnet');
    assert.equal(got.review.effort, base.review.effort);
    assert.equal(got.review.use, base.review.use);
    for (const k of Object.keys(base)) if (k !== 'review') assert.deepEqual(got[k], base[k]);
  });

  test('no overlay: deep-equal to the plugin classes', () => {
    const r = dc(makeProject());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), loadPolicy().classes);
  });

  test('a malformed overlay exits non-zero, names the file, prints nothing on stdout', () => {
    const r = dc(makeProject({ overlay: '{' }));
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /dispatch-policy[.]json/);
  });

  test('an extra argument exits 2', () => {
    const r = dc(makeProject(), ['extra']);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
  });
});

describe('S15 documentation pins', () => {
  test('layer-test.md links the overlay section and names both trait forms', () => {
    const t = norm(readFileSync(join(PLUGIN, 'skills', '_shared', 'layer-test.md'), 'utf8'));
    assert.ok(t.includes('config-format.md#dispatch-overlay'));
    assert.ok(t.includes('dispatch.<phase>.seats.<seat>'));
    assert.ok(t.includes('dispatch.<phase>`'));
  });

  test('config-format.md has the Dispatch overlay section', () => {
    const t = norm(readFileSync(join(REFS, 'config-format.md'), 'utf8'));
    assert.ok(t.split('\n').includes('## Dispatch overlay'));
  });
});
