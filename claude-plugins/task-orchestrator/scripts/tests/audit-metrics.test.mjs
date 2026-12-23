// Tests for scripts/audit-metrics.mjs (contract audit/metrics-v1) and
// scripts/lib/audit-metrics/languages.mjs.
//
// Oracles: the frozen contract C1 (plans/audit-upgrade.md) and the task-scope
// rules R1-R14, each expected value hand-computed on the fixture below it.
// Fixtures are temp git repositories with pinned dates and an empty global
// git config; the CLI is driven through spawnSync(process.execPath).
// Source is ASCII only (non-ASCII file names are written as escapes).

import '../../hooks/tests/hermetic-home.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  cpSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadLanguageTable } from '../lib/audit-metrics/languages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptsDir = path.resolve(here, '..');
const CLI = path.join(scriptsDir, 'audit-metrics.mjs');
const SHIPPED_TABLE = path.join(scriptsDir, 'lib', 'audit-metrics', 'languages.json');

const workRoot = mkdtempSync(path.join(tmpdir(), 'audit-metrics-test-'));
after(() => {
  try {
    rmSync(workRoot, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // best-effort cleanup of a temp directory; read-only git objects on Windows
  }
});

const emptyGitConfig = path.join(workRoot, 'empty.gitconfig');
writeFileSync(emptyGitConfig, '');

const baseEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: emptyGitConfig,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};

const day = (d) => `${d}T12:00:00+00:00`;

function git(dir, args, env = baseEnv) {
  const r = spawnSync('git', ['-C', dir, ...args], { env, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  }
  return r.stdout;
}

// commits: [{date: 'YYYY-MM-DD', files: {relPath: string | Buffer | null (delete)}}]
function makeRepo(name, commits) {
  const dir = path.join(workRoot, name);
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  const shas = [];
  for (const c of commits) {
    for (const [rel, content] of Object.entries(c.files)) {
      const abs = path.join(dir, ...rel.split('/'));
      if (content === null) {
        rmSync(abs);
      } else {
        mkdirSync(path.dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    }
    const env = {
      ...baseEnv,
      GIT_AUTHOR_DATE: day(c.date),
      GIT_COMMITTER_DATE: day(c.date),
    };
    git(dir, ['add', '-A'], env);
    git(dir, ['commit', '-q', '--no-gpg-sign', '-m', 'fixture commit'], env);
    shas.push(git(dir, ['rev-parse', 'HEAD']).trim());
  }
  return { dir, shas };
}

const memo = new Map();
const once = (key, build) => {
  if (!memo.has(key)) memo.set(key, build());
  return memo.get(key);
};

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    env: baseEnv,
    encoding: 'utf8',
    cwd: options.cwd,
    timeout: 120000,
  });
}

let outSeq = 0;
function nextOut() {
  outSeq += 1;
  return path.join(workRoot, 'out', `m${outSeq}.json`);
}

// Runs the CLI on repo with flags; throws unless exit 0; returns parsed JSON and raw text.
function metrics(repo, opts = {}) {
  const out = nextOut();
  const args = [
    '--root', opts.root ?? repo.dir,
    '--paths', opts.paths ?? '.',
    '--since', opts.since ?? '2026-01-01',
    '--recent', opts.recent ?? '2026-06-01',
    '--out', out,
    ...(opts.extra ?? []),
  ];
  const r = runCli(args, { cwd: opts.cwd });
  if (r.status !== 0) {
    throw new Error(`audit-metrics exited ${r.status}: ${r.stderr}`);
  }
  const text = readFileSync(out, 'utf8');
  return { json: JSON.parse(text), text, out, r };
}

const byPath = (json) => Object.fromEntries(json.files.map((f) => [f.path, f]));
const paths = (rows) => rows.map((r) => r.path);

// A three-line indented body: loc 3, indentation levels 0,1,2 (unit 2) -> indentComplexity 3, maxNesting 2.
const body = (name, rev) => `${name}\n  child ${rev}\n    grandchild\n`;

const TOP_LEVEL_KEYS = [
  'contract', 'root', 'paths', 'window', 'generatedFrom', 'files', 'repoHotSet',
  'hotSet', 'coupling', 'trend', 'modules', 'languages', 'notes',
];
const FILE_KEYS = [
  'path', 'lang', 'loc', 'churn', 'churnRecent', 'indentComplexity', 'maxNesting',
  'branchComplexity', 'topFunctions', 'hotspotScore', 'module',
];

// ---------------------------------------------------------------- fixtures

function buildWindow() {
  return makeRepo('window', [
    { date: '2025-12-31', files: { 'f.txt': body('f', 0), 'g.txt': body('g', 0) } },
    { date: '2026-01-01', files: { 'f.txt': body('f', 1) } },
    { date: '2026-03-05', files: { 'f.txt': body('f', 2) } },
    { date: '2026-06-01', files: { 'f.txt': body('f', 3), 'h.txt': body('h', 0) } },
    { date: '2026-06-02', files: { 'f.txt': body('f', 4) } },
  ]);
}

function buildBulk() {
  return makeRepo('bulk', [
    {
      date: '2026-01-02',
      files: {
        'a.txt': body('a', 0), 'b.txt': body('b', 0), 'c.txt': body('c', 0),
        'e.txt': body('e', 0), 'f.txt': body('f', 0), 'gone.txt': body('gone', 0),
        'package-lock.json': '{"v":0}\n',
      },
    },
    {
      date: '2026-01-10',
      files: {
        'a.txt': body('a', 1), 'b.txt': body('b', 1), 'c.txt': body('c', 1),
        'e.txt': body('e', 1), 'gone.txt': body('gone', 1),
      },
    },
    {
      date: '2026-01-20',
      files: {
        'a.txt': body('a', 2), 'b.txt': body('b', 2), 'e.txt': body('e', 2),
        'package-lock.json': '{"v":1}\n',
      },
    },
    { date: '2026-02-01', files: { 'a.txt': body('a', 3), 'b.txt': body('b', 3) } },
    { date: '2026-02-10', files: { 'a.txt': body('a', 4), 'c.txt': body('c', 4) } },
    { date: '2026-02-20', files: { 'gone.txt': null, 'a.txt': body('a', 5) } },
  ]);
}

const KOTLIN_LINES = [
  '/* header if && while',
  '   more header for */',
  'package ex',
  '',
  '// when && catch',
  'fun add(a: Int, b: Int): Int {',
  '    if (a > 0 && b > 0) {',
  '        return a + b',
  '    }',
  '    return 0',
  '}',
  '',
  'fun twice(x: Int) = x * 2',
];
const KOTLIN_LF = `${KOTLIN_LINES.join('\n')}\n`;
const KOTLIN_CRLF = `${KOTLIN_LINES.join('\r\n')}\r\n`;

const PYTHON_TEXT = [
  '# if and or decoy',
  'def alpha(x):',
  '    if x and x > 1:',
  '        for i in range(x):',
  '            x -= i',
  '    color = x + 1',
  '    return color',
  '',
  'async def beta(y):',
  '    return y or 0',
  '',
].join('\n');

const UNKNOWN_TEXT = ['alpha', '  beta if for', '    gamma', '  delta', '# hash', ''].join('\n');

function buildLangs() {
  return makeRepo('langs', [
    {
      date: '2026-02-01',
      files: {
        'K.kt': KOTLIN_LF,
        'p.py': PYTHON_TEXT,
        'data.zz': UNKNOWN_TEXT,
        'Other.ZZ': 'X\n  y\n',
        Makefile: 'all:\n\techo hi\n',
        'blob.dat': Buffer.from([0x61, 0x00, 0x62, 0x0a]),
      },
    },
  ]);
}

function buildProbe() {
  const noise = {
    'CHANGELOG.md': 'x\n  y\n',
    'CHANGES.md': 'x\n  y\n',
    'HISTORY.md': 'x\n  y\n',
    'package-lock.json': '{\n  "a": 1\n}\n',
    'yarn.lock': 'x\n  y\n',
    'deps.lock': 'x\n  y\n',
    'app.min.js': 'x\n  y\n',
    's.min.css': 'x\n  y\n',
    'a.js.map': 'x\n  y\n',
    'node_modules/pkg/i.js': 'x\n  y\n',
    'dist/out.js': 'x\n  y\n',
    'vendor/v.js': 'x\n  y\n',
    'generated/g.kt': 'x\n  y\n',
    'lib/build/o.txt': 'x\n  y\n',
    'tgt/target/t.txt': 'x\n  y\n',
    '.gradle/c.txt': 'x\n  y\n',
    '__pycache__/m.txt': 'x\n  y\n',
    'out/o.txt': 'x\n  y\n',
  };
  const files = {
    ...noise,
    'tabs/mixed.zz': 'a\n\tb\n    c\n',
    'tabs/tab.zz': 'a\n\tb\n\t\tc\n',
    'tabs/two.zz': 'a\n  b\n    c\n',
    'tabs/four.zz': 'a\n    b\n        c\n',
    'eol/lf.kt': KOTLIN_LF,
    'eol/crlf.kt': KOTLIN_CRLF,
    'cmt/tail.kt': [
      '/* open if',
      '        close */ val x = 1',
      'val y = 2 /* start',
      'still when comment */',
      'val z = 3',
      '',
    ].join('\n'),
    'nest/nested.kt': [
      'fun outer(a: Int): Int {',
      '    fun inner(b: Int): Int {',
      '        return if (b > 0) b else 0',
      '    }',
      '    return inner(a)',
      '}',
      '',
    ].join('\n'),
    'rb/foo.rb': [
      'class Foo',
      '  def bar(x)',
      '    if x',
      '      1',
      '    end',
      '  end',
      'end',
      '',
    ].join('\n'),
    'docs/my file.txt': body('space', 0),
    'docs/\u00fcn\u00ef.txt': body('unicode', 0),
    'bin/blob.dat': Buffer.from([0x00, 0x61, 0x0a]),
    'bin/edge.dat': Buffer.concat([Buffer.alloc(7999, 0x61), Buffer.from([0x00]), Buffer.from('z\n')]),
    'bin/late.dat': Buffer.concat([Buffer.alloc(8000, 0x61), Buffer.from([0x00]), Buffer.from('z\n')]),
  };
  return makeRepo('probe', [
    { date: '2026-02-01', files },
    {
      date: '2026-02-02',
      files: {
        'docs/my file.txt': body('space', 1),
        'docs/\u00fcn\u00ef.txt': body('unicode', 1),
      },
    },
  ]);
}

function buildScope() {
  return makeRepo('scope', [
    {
      date: '2026-02-01',
      files: {
        'src/a.txt': body('a', 0), 'src/sub/c.txt': body('c', 0),
        'docs/b.txt': body('b', 0), 'docs/d.txt': body('d', 0),
      },
    },
    { date: '2026-02-02', files: { 'docs/b.txt': body('b', 1), 'docs/d.txt': body('d', 1) } },
    { date: '2026-02-03', files: { 'docs/b.txt': body('b', 2) } },
  ]);
}

function buildBoundary() {
  // round r touches every file whose target churn is >= r: churns f1=1 f2=2 f3=6 f4=7 f5=8
  const target = { 'f1.txt': 1, 'f2.txt': 2, 'f3.txt': 6, 'f4.txt': 7, 'f5.txt': 8 };
  const commits = [];
  for (let r = 1; r <= 8; r += 1) {
    const files = {};
    for (const [name, n] of Object.entries(target)) {
      if (n >= r) files[name] = body(name.replace('.txt', ''), r);
    }
    commits.push({ date: `2026-02-0${r}`, files });
  }
  return makeRepo('boundary', commits);
}

function buildTrend() {
  const children = (n) => `  child\n`.repeat(n);
  const commits = [];
  for (let j = 0; j < 7; j += 1) {
    const files = { 't.txt': `t\n${children(j + 1)}` };
    if (j === 0 || j === 3 || j === 6) {
      const i = j / 3;
      files['u.txt'] = `u\n${children(i + 1)}`;
    }
    commits.push({ date: `2026-03-0${j + 1}`, files });
  }
  return makeRepo('trend', commits);
}

function buildJsCycle() {
  return makeRepo('jscycle', [
    {
      date: '2026-02-01',
      files: {
        'src/x/a.mjs': "import { b } from '../y/b.mjs';\nexport const a = b + 1;\n",
        'src/y/b.mjs':
          "import { a } from '../x/a.mjs';\nimport { c } from '../z/c.mjs';\nexport const b = a + c;\n",
        'src/z/c.mjs':
          "import fs from 'node:fs';\nimport m from './missing.mjs';\nexport const c = fs && m;\n",
      },
    },
  ]);
}

function buildKotlinCycle() {
  return makeRepo('ktcycle', [
    {
      date: '2026-02-01',
      files: {
        'kt/src/com/ex/q/A.kt': [
          'package com.ex.q',
          '',
          'import com.ex.r.B',
          'import com.ex.r.*',
          'import kotlin.collections.List',
          '',
          'class A(val b: B, val l: List<Int>)',
          '',
        ].join('\n'),
        'kt/src/com/ex/r/B.kt': [
          'package com.ex.r',
          '',
          'import com.ex.q.A',
          '',
          'class B(val a: A?)',
          '',
        ].join('\n'),
        'kt/src/com/ex/q/deep/er/C.kt': 'package com.ex.q.deep.er\n\nclass C\n',
      },
    },
  ]);
}

function buildGraph() {
  return makeRepo('graph', [
    {
      date: '2026-02-01',
      files: {
        'src/m1/i.js':
          "import a from '../m2/i.js';\nimport a2 from '../m2/i.js';\nexport default a + a2;\n",
        'src/m2/i.js': "import b from '../m3/i.js';\nexport default b;\n",
        'src/m3/i.js': "import c from '../m1/i.js';\nexport default c;\n",
        'src/m4/i.js': "import d from '../m5/i.js';\nexport default d;\n",
        'src/m5/i.js': "import e from '../m4/i.js';\nexport default e;\n",
        'src/m6/i.js': "import s from './j.js';\nexport default s;\n",
        'src/m6/j.js': 'export default 1;\n',
        'src/m6/k.js': "import k from './k.js';\nexport default k;\n",
        'src/m7/i.js': "import x from '../m1/i.js';\nexport default x;\n",
      },
    },
  ]);
}

function buildRel() {
  return makeRepo('rel', [
    {
      date: '2026-02-01',
      files: {
        'src/x/a.js': [
          "import b from '../y/b';",
          "import z from '../z';",
          "import u from '../../lib/u';",
          "import n from '../../lib/nothere';",
          'export default b + z + u + n;',
          '',
        ].join('\n'),
        'src/y/b.js': 'export default 1;\n',
        'src/z/index.js': 'export default 2;\n',
        'lib/u.js': 'export default 3;\n',
      },
    },
  ]);
}

function buildWorkingTree() {
  const repo = makeRepo('wt', [
    {
      date: '2026-02-01',
      files: { 'a.txt': 'a\n  b\n', 'gone-wt.txt': 'g\n  h\n' },
    },
  ]);
  writeFileSync(path.join(repo.dir, 'a.txt'), 'a\n  b\n  c\n  d\n');
  rmSync(path.join(repo.dir, 'gone-wt.txt'));
  writeFileSync(path.join(repo.dir, 'u.txt'), 'u\n  v\n');
  return repo;
}

// ------------------------------------------------------------------- tests

test('S1: churn and churnRecent use inclusive day bounds (R3)', () => {
  const repo = once('window', buildWindow);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-06-01' });
  assert.equal(json.contract, 'audit/metrics-v1');
  assert.deepEqual(json.paths, ['.']);
  assert.deepEqual(json.window, { since: '2026-01-01', recent: '2026-06-01' });
  assert.deepEqual(json.generatedFrom, { headSha: repo.shas[4] });
  const f = byPath(json);
  // f.txt: commits 2026-01-01, 03-05, 06-01, 06-02 in window; 2025-12-31 is the day before and out.
  assert.equal(f['f.txt'].churn, 4);
  // recent bound day 06-01 is in, so 06-01 and 06-02.
  assert.equal(f['f.txt'].churnRecent, 2);
  // g.txt was only touched the day before the window opens.
  assert.equal(f['g.txt'].churn, 0);
  assert.equal(f['g.txt'].churnRecent, 0);
  // h.txt: one commit exactly on the recent bound day.
  assert.equal(f['h.txt'].churn, 1);
  assert.equal(f['h.txt'].churnRecent, 1);
  // R8, N = 3: f 3/3, h 2/3 -> 0.6667 (4 decimals), g churn 0 -> 0; complexity rank is 1 for all.
  assert.equal(f['f.txt'].hotspotScore, 1);
  assert.equal(f['h.txt'].hotspotScore, 0.6667);
  assert.equal(f['g.txt'].hotspotScore, 0);
  assert.deepEqual(paths(json.repoHotSet), ['f.txt', 'h.txt']);
});

test('S2: bulk commits count toward churn but not coupling; exactly max is not bulk (R2, R3, R10)', () => {
  const repo = once('bulk', buildBulk);
  const { json } = metrics(repo, { extra: ['--max-commit-files', '4'] });
  // noise (package-lock.json) and the file deleted before HEAD are not in the universe
  assert.deepEqual(paths(json.files), ['a.txt', 'b.txt', 'c.txt', 'e.txt', 'f.txt']);
  const f = byPath(json);
  assert.deepEqual(
    ['a.txt', 'b.txt', 'c.txt', 'e.txt', 'f.txt'].map((p) => f[p].churn),
    [6, 4, 3, 3, 1],
  );
  // N = 5 and every file has indentComplexity 3: score = churn rank only.
  assert.deepEqual(
    ['a.txt', 'b.txt', 'c.txt', 'e.txt', 'f.txt'].map((p) => f[p].hotspotScore),
    [1, 0.8, 0.6, 0.6, 0.2],
  );
  const row = (p, churn, score) => ({
    path: p, churn, churnRecent: 0, indentComplexity: 3, hotspotScore: score,
  });
  const rows = [
    row('a.txt', 6, 1), row('b.txt', 4, 0.8), row('c.txt', 3, 0.6),
    row('e.txt', 3, 0.6), row('f.txt', 1, 0.2),
  ];
  assert.deepEqual(json.repoHotSet, rows);
  // R = churn at index 2 of [1,3,3,4,6] = 3; every churn x 3 >= 3
  assert.deepEqual(json.hotSet, rows);
  assert.deepEqual(json.coupling, [
    { path: 'a.txt', commits: 4, partners: [{ path: 'b.txt', count: 2 }, { path: 'c.txt', count: 1 }, { path: 'e.txt', count: 1 }] },
    { path: 'b.txt', commits: 2, partners: [{ path: 'a.txt', count: 2 }, { path: 'e.txt', count: 1 }] },
    { path: 'c.txt', commits: 1, partners: [{ path: 'a.txt', count: 1 }] },
    { path: 'e.txt', commits: 1, partners: [{ path: 'a.txt', count: 1 }, { path: 'b.txt', count: 1 }] },
    { path: 'f.txt', commits: 0, partners: [] },
  ]);
  // R14: a note counts the 2 bulk commits excluded from coupling
  assert.ok(json.notes.includes('2 bulk commit(s) naming more than 4 paths excluded from coupling'), JSON.stringify(json.notes));
});

test('S2b: the default --max-commit-files (40) keeps every commit in coupling', () => {
  const repo = once('bulk', buildBulk);
  const { json } = metrics(repo);
  const a = json.coupling.find((c) => c.path === 'a.txt');
  assert.deepEqual(a, {
    path: 'a.txt',
    commits: 6,
    partners: [
      { path: 'b.txt', count: 4 },
      { path: 'c.txt', count: 3 },
      { path: 'e.txt', count: 3 },
      { path: 'f.txt', count: 1 },
    ],
  });
});

test('S3: Kotlin file gives the documented fields (R4-R7)', () => {
  const repo = once('langs', buildLangs);
  const { json } = metrics(repo);
  const k = byPath(json)['K.kt'];
  assert.match(k.lang, /kotlin/i);
  assert.equal(k.loc, 8);
  assert.equal(k.indentComplexity, 5);
  assert.equal(k.maxNesting, 2);
  // only line 7 holds tokens (if, &&); decoys in the two comment forms are excluded
  assert.equal(k.branchComplexity, 2);
  assert.deepEqual(k.topFunctions, [
    { name: 'add', line: 6, length: 6, branches: 2 },
    { name: 'twice', line: 13, length: 1, branches: 0 },
  ]);
  assert.deepEqual(Object.keys(k), FILE_KEYS);
});

test('S4: Python file gives the documented fields; for is not or (R4-R7)', () => {
  const repo = once('langs', buildLangs);
  const { json } = metrics(repo);
  const p = byPath(json)['p.py'];
  assert.match(p.lang, /python/i);
  assert.equal(p.loc, 8);
  assert.equal(p.indentComplexity, 9);
  assert.equal(p.maxNesting, 3);
  // if, and, for, or; 'color' and 'for' contain 'or' but not as a word
  assert.equal(p.branchComplexity, 4);
  assert.deepEqual(p.topFunctions, [
    { name: 'alpha', line: 2, length: 6, branches: 3 },
    { name: 'beta', line: 9, length: 2, branches: 1 },
  ]);
});

test('S5: unknown extension gets indentation only; binary skipped; extensions counted (R1, R13)', () => {
  const repo = once('langs', buildLangs);
  const { json } = metrics(repo);
  const f = byPath(json);
  const z = f['data.zz'];
  assert.equal(z.lang, null);
  assert.equal(z.branchComplexity, null);
  assert.equal(z.topFunctions, null);
  // no comment lines for an unknown language: all 5 non-blank lines count
  assert.equal(z.loc, 5);
  assert.equal(z.indentComplexity, 4);
  assert.equal(z.maxNesting, 2);
  const mk = f.Makefile;
  assert.equal(mk.lang, null);
  assert.equal(mk.loc, 2);
  assert.equal(mk.indentComplexity, 1);
  assert.equal(f['blob.dat'], undefined, 'NUL-byte file must be skipped');
  assert.deepEqual(json.languages.recognised, { '.kt': 1, '.py': 1 });
  assert.deepEqual(json.languages.unrecognised, { '(none)': 1, '.zz': 2 });
  for (const group of [json.languages.recognised, json.languages.unrecognised]) {
    assert.deepEqual(Object.keys(group), [...Object.keys(group)].sort());
  }
});

test('S6: relative imports roll up to modules; Tarjan finds the 2-cycle (R12)', () => {
  const repo = once('jscycle', buildJsCycle);
  const { json } = metrics(repo, { paths: 'src', extra: ['--module-depth', '1'] });
  const m = json.modules;
  assert.equal(m.depth, 1);
  assert.deepEqual(m.edges, [
    { from: 'src/x', to: 'src/y', count: 1 },
    { from: 'src/y', to: 'src/x', count: 1 },
    { from: 'src/y', to: 'src/z', count: 1 },
  ]);
  assert.deepEqual(m.nodes, [
    { id: 'src/x', files: 1, loc: 2, fanIn: 1, fanOut: 1, instability: 0.5 },
    { id: 'src/y', files: 1, loc: 3, fanIn: 1, fanOut: 2, instability: 0.667 },
    { id: 'src/z', files: 1, loc: 3, fanIn: 1, fanOut: 0, instability: 0 },
  ]);
  assert.deepEqual(m.cycles, [['src/x', 'src/y']]);
  // node:fs and ./missing.mjs
  assert.equal(m.unresolved, 2);
});

test('S7: Kotlin package imports resolve by path suffix; default depth 2 (R12)', () => {
  const repo = once('ktcycle', buildKotlinCycle);
  const { json } = metrics(repo, { paths: 'kt' });
  const m = json.modules;
  assert.equal(m.depth, 2);
  assert.deepEqual(m.cycles, [['kt/src/com/ex/q', 'kt/src/com/ex/r']]);
  // kotlin.collections.List matches no file anywhere
  assert.equal(m.unresolved, 1);
  // com.ex.r.B and com.ex.r.* (trailing star dropped) both resolve to module r
  assert.deepEqual(m.edges, [
    { from: 'kt/src/com/ex/q', to: 'kt/src/com/ex/r', count: 2 },
    { from: 'kt/src/com/ex/r', to: 'kt/src/com/ex/q', count: 1 },
  ]);
  // C.kt sits 3 directories below the base: only the first 2 segments below it name the module
  assert.deepEqual(m.nodes, [
    { id: 'kt/src/com/ex/q', files: 1, loc: 5, fanIn: 1, fanOut: 1, instability: 0.5 },
    { id: 'kt/src/com/ex/q/deep', files: 1, loc: 2, fanIn: 0, fanOut: 0, instability: 0 },
    { id: 'kt/src/com/ex/r', files: 1, loc: 3, fanIn: 1, fanOut: 1, instability: 0.5 },
  ]);
});

test('S8: same input gives byte-identical JSON in the C1 key order (R13)', () => {
  const repo = once('bulk', buildBulk);
  const first = metrics(repo, { extra: ['--max-commit-files', '4'] });
  const second = metrics(repo, { extra: ['--max-commit-files', '4'] });
  assert.notEqual(first.out, second.out);
  assert.deepEqual(readFileSync(first.out), readFileSync(second.out));
  assert.equal(first.text, `${JSON.stringify(first.json, null, 2)}\n`);
  assert.deepEqual(Object.keys(first.json), TOP_LEVEL_KEYS);
  assert.deepEqual(Object.keys(first.json.files[0]), FILE_KEYS);
});

test('S9: a --paths entry without files gives a note naming it; others still scoped (R14)', () => {
  const repo = once('scope', buildScope);
  const { json } = metrics(repo, { paths: 'src,nopath' });
  assert.deepEqual(paths(json.files), ['src/a.txt', 'src/sub/c.txt']);
  assert.ok(json.notes.includes('--paths entry "nopath" matches no files'), JSON.stringify(json.notes));
});

test('S9b: scores are normalised over the whole repository; hot sets follow R9', () => {
  const repo = once('scope', buildScope);
  const { json } = metrics(repo, { paths: 'src' });
  // N = 4: churn a 1, c 1, d 2, b 3 -> a and c rank 2/4 = 0.5 (a scoped-only N would give 1)
  const f = byPath(json);
  assert.equal(f['src/a.txt'].hotspotScore, 0.5);
  assert.equal(f['src/sub/c.txt'].hotspotScore, 0.5);
  assert.deepEqual(paths(json.repoHotSet), ['docs/b.txt', 'docs/d.txt', 'src/a.txt', 'src/sub/c.txt']);
  // R = churn at index 1 of [1,1,2,3] = 1: both scoped files pass churn x 3 >= 1
  assert.deepEqual(paths(json.hotSet), ['src/a.txt', 'src/sub/c.txt']);
});

test('S9c: duplicate and overlapping --paths entries list each file once', () => {
  const repo = once('scope', buildScope);
  const { json } = metrics(repo, { paths: 'src,src/sub,src' });
  assert.deepEqual(paths(json.files), ['src/a.txt', 'src/sub/c.txt']);
});

test('S10: usage errors exit 2 with a stderr message and write no --out (R14)', () => {
  const repo = once('window', buildWindow);
  const plain = path.join(workRoot, 'plain');
  mkdirSync(plain, { recursive: true });
  const valid = { root: repo.dir, paths: '.', since: '2026-01-01', recent: '2026-06-01' };
  const badPattern = path.join(workRoot, 'usage-bad-pattern.json');
  writeFileSync(badPattern, JSON.stringify({ languages: [{ name: 'Quirk', extensions: ['.qk'], functionPatterns: ['('] }] }));
  const badLiteral = path.join(workRoot, 'usage-bad-literal.json');
  writeFileSync(badLiteral, JSON.stringify({ languages: [{ name: 'Quirk', extensions: ['.qk'], literals: [{ open: '' }] }] }));
  // A table whose one language carries `keys`; the reason line must name the language.
  const badTable = (label, keys) => {
    const p = path.join(workRoot, `usage-bad-${label}.json`);
    writeFileSync(p, JSON.stringify({ languages: [{ name: 'Quirk', extensions: ['.qk'], ...keys }] }));
    return ['--lang-table', p];
  };
  const q = { open: "'", close: "'" };
  const cases = [
    // [label, one change from the valid call, the flag the reason line must name]
    ['missing --root', { root: null }, /--root/],
    ['missing --paths', { paths: null }, /--paths/],
    ['missing --since', { since: null }, /--since/],
    ['missing --recent', { recent: null }, /--recent/],
    ['missing --out', { out: null }, /--out/],
    ['month 13', { since: '2026-13-01' }, /--since/],
    ['day 30 of February', { since: '2026-02-30' }, /--since/],
    ['unpadded date', { recent: '2026-6-1' }, /--recent/],
    ['not a date', { since: 'tomorrow' }, /--since/],
    ['recent before since', { since: '2026-06-01', recent: '2026-05-31' }, /--recent/],
    ['--top 0', { extra: ['--top', '0'] }, /--top/],
    ['--top -1', { extra: ['--top', '-1'] }, /--top/],
    ['--top 1.5', { extra: ['--top', '1.5'] }, /--top/],
    ['--top abc', { extra: ['--top', 'abc'] }, /--top/],
    ['--module-depth 0', { extra: ['--module-depth', '0'] }, /--module-depth/],
    ['--max-commit-files 0', { extra: ['--max-commit-files', '0'] }, /--max-commit-files/],
    ['root that is not a git work tree', { root: plain }, /--root/],
    ['root that does not exist', { root: path.join(workRoot, 'does-not-exist') }, /--root/],
    ['--lang-table with an invalid pattern', { extra: ['--lang-table', badPattern] }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with a malformed literal descriptor', { extra: ['--lang-table', badLiteral] }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with literals that are not an array', { extra: badTable('lit-array', { literals: q }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with a literal that is not an object', { extra: badTable('lit-object', { literals: ['"'] }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with an empty literal close', { extra: badTable('lit-close', { literals: [{ ...q, close: '' }] }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with a two-character escape', { extra: badTable('lit-escape', { literals: [{ ...q, escape: '\\\\' }] }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with a non-boolean multiline', { extra: badTable('lit-multiline', { literals: [{ ...q, multiline: 'yes' }] }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with an empty interpolation', { extra: badTable('lit-interp', { literals: [{ ...q, interpolation: '' }] }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with a non-boolean char', { extra: badTable('lit-char', { literals: [{ ...q, char: 'yes' }] }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table with a non-boolean regexLiterals', { extra: badTable('regex', { regexLiterals: 'yes' }) }, /--lang-table[\s\S]*Quirk/],
    ['--lang-table naming a missing file', { extra: ['--lang-table', path.join(workRoot, 'no-such-table.json')] }, /--lang-table/],
  ];
  cases.forEach(([label, change, flag], i) => {
    const out = path.join(workRoot, 'usage', String(i), 'm.json');
    const cfg = { ...valid, out, ...change };
    const args = [];
    for (const key of ['root', 'paths', 'since', 'recent', 'out']) {
      if (cfg[key] !== null) args.push(`--${key}`, cfg[key]);
    }
    args.push(...(change.extra ?? []));
    const r = runCli(args);
    assert.equal(r.status, 2, `${label}: exit ${r.status}, stderr ${r.stderr}`);
    // The reason is the stderr text outside the usage line: the usage line names every flag,
    // so matching the whole of stderr would accept any rejection for any case.
    const reason = r.stderr.split(/\r?\n/).filter((l) => l.trim() && !/^usage:/i.test(l.trim())).join('\n');
    assert.match(reason, flag, `${label}: reason does not name the flag, stderr ${r.stderr}`);
    assert.equal(existsSync(out), false, `${label}: --out was written`);
  });
});

const stderrLines = (r) => r.stderr.split(/\r?\n/).filter((l) => l.trim() !== '');
const reasonOf = (r) => stderrLines(r).filter((l) => !/^usage:/i.test(l.trim())).join('\n');

// A directory link (junction on win32); false when the platform or permissions refuse to create one.
function tryLink(target, linkPath) {
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

function runWith(repo, out, extra = [], opts = {}) {
  return runCli([
    '--root', opts.root ?? repo.dir, '--paths', '.', '--since', '2026-01-01', '--recent', '2026-06-01',
    '--out', out, ...extra,
  ]);
}

test('S10c: an unusable bundled language table exits 1 with one line that is not a usage error', () => {
  const repo = once('window', buildWindow);
  const tree = path.join(workRoot, 'bundled-copy', 'scripts');
  mkdirSync(tree, { recursive: true });
  cpSync(path.join(scriptsDir, 'lib'), path.join(tree, 'lib'), { recursive: true });
  cpSync(CLI, path.join(tree, 'audit-metrics.mjs'));
  const copiedTable = path.join(tree, 'lib', 'audit-metrics', 'languages.json');
  writeFileSync(copiedTable, '{');
  const out = path.join(workRoot, 'bundled-copy', 'm.json');
  const r = spawnSync(process.execPath, [
    path.join(tree, 'audit-metrics.mjs'), '--root', repo.dir, '--paths', '.', '--since', '2026-01-01',
    '--recent', '2026-06-01', '--out', out,
  ], { env: baseEnv, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 1, r.stderr);
  const lines = stderrLines(r);
  assert.equal(lines.length, 1, r.stderr);
  assert.ok(lines[0].startsWith('language table '), lines[0]);
  assert.ok(lines[0].includes(copiedTable), lines[0]);
  assert.doesNotMatch(r.stderr, /--lang-table|usage:/i);
  assert.equal(existsSync(out), false);
});

test('S10d: a --root below the top level of its work tree exits 2 naming the top level', () => {
  const repo = once('scope', buildScope);
  const top = git(repo.dir, ['rev-parse', '--show-toplevel']).trim();
  const out = nextOut();
  const r = runWith(repo, out, [], { root: path.join(repo.dir, 'src') });
  assert.equal(r.status, 2, r.stderr);
  const reason = reasonOf(r);
  assert.match(reason, /--root/);
  assert.ok(reason.includes(top), reason);
  assert.equal(existsSync(out), false);
});

test('S10d probe: a --root spelled through a directory link to the top level is accepted', (t) => {
  const repo = once('scope', buildScope);
  const link = path.join(workRoot, 'root-link');
  if (!tryLink(repo.dir, link)) return t.skip('cannot create a directory link');
  const { json } = metrics(repo, { root: link });
  assert.equal(json.contract, 'audit/metrics-v1');
});

test('S10e: --digest-out reaching --out through a directory link exits 2 before any write', (t) => {
  const real = path.join(workRoot, 'link-real');
  mkdirSync(real, { recursive: true });
  const link = path.join(workRoot, 'link-alias');
  if (!tryLink(real, link)) return t.skip('cannot create a directory link');
  const repo = once('window', buildWindow);
  const r = runWith(repo, path.join(real, 'm.json'), ['--digest-out', path.join(link, 'm.json')]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(reasonOf(r), /--digest-out/);
  assert.equal(existsSync(path.join(real, 'm.json')), false);
  assert.equal(existsSync(path.join(link, 'm.json')), false);
});

test('S10e: --digest-out in a directory spelled in another case exits 2 where the volume folds case', (t) => {
  const dir = path.join(workRoot, 'casedir');
  mkdirSync(dir, { recursive: true });
  const upper = path.join(workRoot, 'CASEDIR');
  if (!existsSync(upper)) return t.skip('case-sensitive volume');
  const repo = once('window', buildWindow);
  const r = runWith(repo, path.join(dir, 'm.json'), ['--digest-out', path.join(upper, 'm.json')]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(reasonOf(r), /--digest-out/);
  assert.equal(existsSync(path.join(dir, 'm.json')), false);
});

test('S10f: a write failure exits 1 with one line naming the path and no stack', () => {
  const repo = once('window', buildWindow);
  const blocker = path.join(workRoot, 'blocker-file');
  writeFileSync(blocker, 'x');
  // --digest-out parent is a regular file: nothing may be written, --out included
  const out1 = nextOut();
  const digest1 = path.join(blocker, 'd.json');
  const r1 = runWith(repo, out1, ['--digest-out', digest1]);
  assert.equal(r1.status, 1, r1.stderr);
  assert.equal(stderrLines(r1).length, 1, r1.stderr);
  assert.ok(r1.stderr.includes('cannot write') && r1.stderr.includes(path.resolve(digest1)), r1.stderr);
  assert.doesNotMatch(r1.stderr, /^\s+at /m);
  assert.equal(existsSync(out1), false, '--out written before the digest target was checked');
  // --out parent is a regular file: the digest must not be written
  const digest2 = path.join(workRoot, 'fresh-digest-dir', 'd.json');
  const out2 = path.join(blocker, 'm.json');
  const r2 = runWith(repo, out2, ['--digest-out', digest2]);
  assert.equal(r2.status, 1, r2.stderr);
  assert.equal(stderrLines(r2).length, 1, r2.stderr);
  assert.ok(r2.stderr.includes('cannot write') && r2.stderr.includes(path.resolve(out2)), r2.stderr);
  assert.doesNotMatch(r2.stderr, /^\s+at /m);
  assert.equal(existsSync(digest2), false);
  // --digest-out names an existing directory
  const out3 = nextOut();
  const dirTarget = path.join(workRoot, 'digest-is-dir');
  mkdirSync(dirTarget, { recursive: true });
  const r3 = runWith(repo, out3, ['--digest-out', dirTarget]);
  assert.equal(r3.status, 1, r3.stderr);
  assert.ok(r3.stderr.includes('it is a directory'), r3.stderr);
  assert.equal(stderrLines(r3).length, 1, r3.stderr);
  assert.equal(existsSync(out3), false);
});

test('S10b: accepted boundary values and parent directories of --out are created', () => {
  const repo = once('window', buildWindow);
  const out = path.join(workRoot, 'deep', 'er', 'm.json');
  const r = runCli([
    '--root', repo.dir, '--paths', '.', '--since', '2026-06-01', '--recent', '2026-06-01',
    '--out', out, '--top', '1', '--module-depth', '1', '--max-commit-files', '1',
  ]);
  assert.equal(r.status, 0, r.stderr);
  const json = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(json.window, { since: '2026-06-01', recent: '2026-06-01' });
  // Long window = recent window = 2026-06-01 on: f.txt has 2 commits (06-01, 06-02), h.txt 1, g.txt 0.
  // N = 3, all three files have indentComplexity 3: f scores 3/3 x 3/3 = 1, h 2/3 x 1, so --top 1 keeps f.txt only.
  assert.deepEqual(json.repoHotSet, [
    { path: 'f.txt', churn: 2, churnRecent: 2, indentComplexity: 3, hotspotScore: 1 },
  ]);
});

test('S11: --since after the last commit gives zero churn, empty sets and a note (R3, R9, R14)', () => {
  const repo = once('window', buildWindow);
  const { json } = metrics(repo, { since: '2026-12-01', recent: '2026-12-15' });
  assert.deepEqual(json.generatedFrom, { headSha: repo.shas[4] });
  assert.deepEqual(json.files.map((f) => f.churn), [0, 0, 0]);
  assert.deepEqual(json.files.map((f) => f.hotspotScore), [0, 0, 0]);
  assert.deepEqual(json.repoHotSet, []);
  assert.deepEqual(json.hotSet, []);
  assert.deepEqual(json.coupling, []);
  assert.deepEqual(json.trend, []);
  // R14: the note for a window without commits names the window start.
  assert.ok(json.notes.includes('no commits on or after 2026-12-01'), JSON.stringify(json.notes));
});

test('S11b: a repository without commits exits 0, headSha null, a note (R14)', () => {
  const dir = path.join(workRoot, 'empty-repo');
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  const { json } = metrics({ dir });
  assert.deepEqual(json.generatedFrom, { headSha: null });
  assert.deepEqual(json.files, []);
  assert.deepEqual(json.hotSet, []);
  // R14: the note for a repository without commits.
  assert.ok(json.notes.includes('repository has no commits'), JSON.stringify(json.notes));
});

test('S12: hot-set cut is churn x 3 >= R, boundary inclusive (R9)', () => {
  const repo = once('boundary', buildBoundary);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-02-05' });
  const row = (p, churn, churnRecent, score) => ({
    path: p, churn, churnRecent, indentComplexity: 3, hotspotScore: score,
  });
  assert.deepEqual(json.repoHotSet, [
    row('f5.txt', 8, 4, 1), row('f4.txt', 7, 3, 0.8), row('f3.txt', 6, 2, 0.6),
    row('f2.txt', 2, 0, 0.4), row('f1.txt', 1, 0, 0.2),
  ]);
  // R = churn at index 2 of [1,2,6,7,8] = 6: f2 has 2 x 3 == 6 (in), f1 has 1 x 3 < 6 (out)
  assert.deepEqual(json.hotSet, [
    row('f5.txt', 8, 4, 1), row('f4.txt', 7, 3, 0.8), row('f3.txt', 6, 2, 0.6),
    row('f2.txt', 2, 0, 0.4),
  ]);
  assert.deepEqual(json.coupling, [
    { path: 'f5.txt', commits: 8, partners: [{ path: 'f4.txt', count: 7 }, { path: 'f3.txt', count: 6 }, { path: 'f2.txt', count: 2 }, { path: 'f1.txt', count: 1 }] },
    { path: 'f4.txt', commits: 7, partners: [{ path: 'f5.txt', count: 7 }, { path: 'f3.txt', count: 6 }, { path: 'f2.txt', count: 2 }, { path: 'f1.txt', count: 1 }] },
    { path: 'f3.txt', commits: 6, partners: [{ path: 'f4.txt', count: 6 }, { path: 'f5.txt', count: 6 }, { path: 'f2.txt', count: 2 }, { path: 'f1.txt', count: 1 }] },
    { path: 'f2.txt', commits: 2, partners: [{ path: 'f3.txt', count: 2 }, { path: 'f4.txt', count: 2 }, { path: 'f5.txt', count: 2 }, { path: 'f1.txt', count: 1 }] },
  ]);
});

test('S12b: --top limits both hot sets and the partner lists', () => {
  const repo = once('boundary', buildBoundary);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-02-05', extra: ['--top', '2'] });
  assert.deepEqual(paths(json.repoHotSet), ['f5.txt', 'f4.txt']);
  assert.deepEqual(paths(json.hotSet), ['f5.txt', 'f4.txt']);
  assert.deepEqual(json.coupling[0].partners, [
    { path: 'f4.txt', count: 7 },
    { path: 'f3.txt', count: 6 },
  ]);
});

test('S13: trend samples oldest first, 6 of 7 commits at indices 0,1,2,4,5,6 (R11)', () => {
  const repo = once('trend', buildTrend);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-03-05' });
  const s = repo.shas;
  assert.deepEqual(paths(json.hotSet), ['t.txt', 'u.txt']);
  assert.deepEqual(json.trend, [
    {
      path: 't.txt',
      samples: [
        { sha: s[0], date: '2026-03-01', indentComplexity: 1 },
        { sha: s[1], date: '2026-03-02', indentComplexity: 2 },
        { sha: s[2], date: '2026-03-03', indentComplexity: 3 },
        { sha: s[4], date: '2026-03-05', indentComplexity: 5 },
        { sha: s[5], date: '2026-03-06', indentComplexity: 6 },
        { sha: s[6], date: '2026-03-07', indentComplexity: 7 },
      ],
    },
    {
      path: 'u.txt',
      // 3 commits (k <= 6): all of them, oldest first
      samples: [
        { sha: s[0], date: '2026-03-01', indentComplexity: 1 },
        { sha: s[3], date: '2026-03-04', indentComplexity: 2 },
        { sha: s[6], date: '2026-03-07', indentComplexity: 3 },
      ],
    },
  ]);
  for (const entry of json.trend) {
    for (const sample of entry.samples) assert.match(sample.sha, /^[0-9a-f]{40}$/);
  }
});

test('S14: the timed run on the real repository (AC4) is manual, see the manifest', () => {
  // No assertion here by design: the plan marks S14 manual (no test file).
  assert.ok(existsSync(CLI), 'CLI exists at the declared path');
});

// ------------------------------------------------------------------ probes

test('probe: tab counts 4 columns, 2- and 4-space nesting agree, CRLF equals LF (R4, R5)', () => {
  const repo = once('probe', buildProbe);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-02-02' });
  const f = byPath(json);
  // columns 0,4,4: unit 4 -> levels 0,1,1; a tab weighing 1 column would give 5
  assert.equal(f['tabs/mixed.zz'].indentComplexity, 2);
  assert.equal(f['tabs/mixed.zz'].maxNesting, 1);
  assert.equal(f['tabs/mixed.zz'].loc, 3);
  for (const p of ['tabs/tab.zz', 'tabs/two.zz', 'tabs/four.zz']) {
    assert.equal(f[p].indentComplexity, 3, p);
    assert.equal(f[p].maxNesting, 2, p);
  }
  const lf = { ...f['eol/lf.kt'] };
  const crlf = { ...f['eol/crlf.kt'] };
  delete lf.path;
  delete crlf.path;
  assert.deepEqual(crlf, lf);
  assert.equal(crlf.loc, 8);
  assert.equal(crlf.branchComplexity, 2);
});

test('probe: code after a block-comment end, default indent unit, nested functions (R4-R7)', () => {
  const repo = once('probe', buildProbe);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-02-02' });
  const f = byPath(json);
  const tail = f['cmt/tail.kt'];
  // line 2 closes the block but code follows: counted; line 3 opens a block after code: counted;
  // line 4 closes with nothing after: comment
  assert.equal(tail.loc, 3);
  // columns 8,0,0 have no positive increase: unit 4, levels 2,0,0
  assert.equal(tail.indentComplexity, 2);
  assert.equal(tail.maxNesting, 2);
  assert.equal(tail.branchComplexity, 0);
  assert.deepEqual(tail.topFunctions, []);
  const nested = f['nest/nested.kt'];
  assert.equal(nested.indentComplexity, 5);
  assert.equal(nested.branchComplexity, 1);
  assert.deepEqual(nested.topFunctions, [
    { name: 'outer', line: 1, length: 6, branches: 1 },
    { name: 'inner', line: 2, length: 3, branches: 1 },
  ]);
});

test('probe: end-style (Ruby) function span (R7)', () => {
  const repo = once('probe', buildProbe);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-02-02' });
  const rb = byPath(json)['rb/foo.rb'];
  assert.match(rb.lang, /ruby/i, 'Ruby is a shipped language');
  const bar = rb.topFunctions.find((fn) => fn.name === 'bar');
  assert.ok(bar, JSON.stringify(rb.topFunctions));
  assert.equal(bar.line, 2);
  assert.equal(bar.length, 5);
});

test('probe: noise, binary boundary, space and non-ASCII paths (R1, R2, R3)', () => {
  const repo = once('probe', buildProbe);
  const { json } = metrics(repo, { since: '2026-01-01', recent: '2026-02-02' });
  const uni = 'docs/\u00fcn\u00ef.txt';
  const expected = [
    'bin/late.dat', 'cmt/tail.kt', 'docs/my file.txt', uni, 'eol/crlf.kt', 'eol/lf.kt',
    'nest/nested.kt', 'rb/foo.rb', 'tabs/four.zz', 'tabs/mixed.zz', 'tabs/tab.zz', 'tabs/two.zz',
  ].sort();
  // bin/blob.dat (NUL at 0) and bin/edge.dat (NUL at byte 7999) are binary; bin/late.dat
  // has its first NUL at byte 8000, outside the first 8000 bytes, so it is text.
  assert.deepEqual(paths(json.files), expected);
  const f = byPath(json);
  assert.equal(f['bin/late.dat'].loc, 1);
  // the log path and the ls-files path must agree for a space and for non-ASCII characters
  assert.equal(f['docs/my file.txt'].churn, 2);
  assert.equal(f['docs/my file.txt'].churnRecent, 1);
  assert.equal(f[uni].churn, 2);
  assert.equal(f[uni].churnRecent, 1);
});

test('probe: 3-cycle beside a 2-cycle, self import, repeated import lines (R12)', () => {
  const repo = once('graph', buildGraph);
  const { json } = metrics(repo, { paths: 'src', extra: ['--module-depth', '1'] });
  const m = json.modules;
  assert.deepEqual(m.cycles, [['src/m1', 'src/m2', 'src/m3'], ['src/m4', 'src/m5']]);
  assert.deepEqual(m.edges, [
    { from: 'src/m1', to: 'src/m2', count: 2 },
    { from: 'src/m2', to: 'src/m3', count: 1 },
    { from: 'src/m3', to: 'src/m1', count: 1 },
    { from: 'src/m4', to: 'src/m5', count: 1 },
    { from: 'src/m5', to: 'src/m4', count: 1 },
    { from: 'src/m7', to: 'src/m1', count: 1 },
  ]);
  assert.deepEqual(m.nodes, [
    { id: 'src/m1', files: 1, loc: 3, fanIn: 2, fanOut: 1, instability: 0.333 },
    { id: 'src/m2', files: 1, loc: 2, fanIn: 1, fanOut: 1, instability: 0.5 },
    { id: 'src/m3', files: 1, loc: 2, fanIn: 1, fanOut: 1, instability: 0.5 },
    { id: 'src/m4', files: 1, loc: 2, fanIn: 1, fanOut: 1, instability: 0.5 },
    { id: 'src/m5', files: 1, loc: 2, fanIn: 1, fanOut: 1, instability: 0.5 },
    { id: 'src/m6', files: 3, loc: 5, fanIn: 0, fanOut: 0, instability: 0 },
    { id: 'src/m7', files: 1, loc: 2, fanIn: 0, fanOut: 1, instability: 1 },
  ]);
  assert.equal(m.unresolved, 0);
});

test('probe: extensionless and directory-index relative imports; outside scope ignored (R12)', () => {
  const repo = once('rel', buildRel);
  const { json } = metrics(repo, { paths: 'src', extra: ['--module-depth', '1'] });
  const m = json.modules;
  assert.deepEqual(m.edges, [
    { from: 'src/x', to: 'src/y', count: 1 },
    { from: 'src/x', to: 'src/z', count: 1 },
  ]);
  // lib/u.js is in the repository but outside --paths: ignored; lib/nothere matches nothing
  assert.equal(m.unresolved, 1);
  assert.deepEqual(m.cycles, []);
  assert.deepEqual(m.nodes, [
    { id: 'src/x', files: 1, loc: 5, fanIn: 0, fanOut: 2, instability: 1 },
    { id: 'src/y', files: 1, loc: 1, fanIn: 1, fanOut: 0, instability: 0 },
    { id: 'src/z', files: 1, loc: 1, fanIn: 1, fanOut: 0, instability: 0 },
  ]);
});

test('probe: metrics read the working tree; untracked and missing tracked files are skipped (R1)', () => {
  const repo = once('wt', buildWorkingTree);
  const { json } = metrics(repo);
  assert.deepEqual(paths(json.files), ['a.txt']);
  const a = json.files[0];
  assert.equal(a.loc, 4);
  assert.equal(a.indentComplexity, 3);
  assert.equal(a.churn, 1);
});

test('probe: --root spelling does not change the root field (R13; backslashes are platform-bound)', () => {
  const repo = once('window', buildWindow);
  const expected = path.resolve(repo.dir).split(path.sep).join('/');
  const native = metrics(repo);
  assert.equal(native.json.root, expected);
  const trailing = metrics(repo, { root: `${repo.dir}${path.sep}` });
  assert.equal(trailing.json.root, expected);
  const relative = metrics(repo, { root: '.', cwd: repo.dir });
  assert.equal(relative.json.root, expected);
  if (process.platform === 'win32') {
    assert.equal(native.json.root.includes('\\'), false);
  }
});

test('probe: --lang-table replaces the shipped table, language and noise rules alike', () => {
  const repo = once('langs', buildLangs);
  const shipped = JSON.parse(readFileSync(SHIPPED_TABLE, 'utf8'));
  const custom = JSON.parse(JSON.stringify(shipped));
  custom.languages = custom.languages.filter((l) => !/^kotlin$/i.test(l.name));
  assert.ok(custom.languages.length < shipped.languages.length, 'fixture removes exactly Kotlin');
  custom.noise.basenames.push('Makefile');
  const tablePath = path.join(workRoot, 'custom-table.json');
  writeFileSync(tablePath, JSON.stringify(custom));
  const { json } = metrics(repo, { extra: ['--lang-table', tablePath] });
  const f = byPath(json);
  const k = f['K.kt'];
  assert.equal(k.lang, null);
  assert.equal(k.branchComplexity, null);
  assert.equal(k.topFunctions, null);
  // unknown language: the 11 non-blank lines all count (comments included)
  assert.equal(k.loc, 11);
  assert.equal(k.indentComplexity, 5);
  assert.equal(f.Makefile, undefined, 'added noise basename must exclude the file');
  assert.deepEqual(json.languages.recognised, { '.py': 1 });
  assert.deepEqual(json.languages.unrecognised, { '.kt': 1, '.zz': 2 });
});

// ------------------------------------------------- languages.mjs (library)

test('languages: shipped table recognises the C1 language list and rejects unknown extensions', () => {
  const table = loadLanguageTable(JSON.parse(readFileSync(SHIPPED_TABLE, 'utf8')));
  const known = [
    'x.kt', 'x.java', 'x.js', 'x.mjs', 'x.ts', 'x.go', 'x.rs', 'x.py', 'x.cs',
    'x.swift', 'x.rb', 'x.c', 'x.cpp', 'x.h', 'x.php',
  ];
  for (const p of known) {
    assert.ok(table.langFor(`src/${p}`), `${p} should be a known language`);
  }
  assert.equal(table.langFor('src/x.zz') ?? null, null);
  assert.equal(table.langFor('Makefile') ?? null, null);
});

test('languages: noise rules of R2 (basenames, suffixes, path segments)', () => {
  const table = loadLanguageTable(JSON.parse(readFileSync(SHIPPED_TABLE, 'utf8')));
  const basenames = [
    'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'Gemfile.lock',
    'poetry.lock', 'composer.lock', 'go.sum', 'gradle.lockfile', 'CHANGELOG.md',
    'CHANGES.md', 'HISTORY.md',
  ];
  for (const name of basenames) {
    assert.equal(table.isNoise(name), true, name);
    assert.equal(table.isNoise(`sub/dir/${name}`), true, `sub/dir/${name}`);
  }
  for (const suffix of ['.lock', '.min.js', '.min.css', '.map']) {
    assert.equal(table.isNoise(`a/b/file${suffix}`), true, suffix);
  }
  const segments = [
    'node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'generated', '__pycache__', '.gradle',
  ];
  for (const seg of segments) {
    assert.equal(table.isNoise(`p/${seg}/f.txt`), true, seg);
    assert.equal(table.isNoise(`${seg}/f.txt`), true, `${seg}/f.txt`);
  }
  // near misses are not noise
  for (const p of [
    'src/main/App.kt', 'README.md', 'src/builder/x.kt', 'notnode_modules/x.js',
    'a/distant/x.js', 'admin.js', 'docs/CHANGELOG.md.bak', 'x.locked', 'a/outer/x.txt',
  ]) {
    assert.equal(table.isNoise(p), false, p);
  }
});

// ------------------------------------------- module bases (item bf401ffd, test-author seat)
//
// Oracle: the item's task-scope D1. A module id is a base plus up to N directory segments below it. The
// base of a file is the deepest group base above it. A group is the scoped files under one source root
// (package languages, root derived from an import's matched path suffix) or a connected component of
// resolved relative imports (relative languages); its base is the longest common directory of its files.
// A file under no group base keeps the --paths entry base ('' for '.'). Every expected id below is
// hand-computed from that rule on the fixture beside it; nothing is read from the implementation.

const KT_CORE = 'app/src/main/kotlin/com/acme/core';
const KT_TEST_CORE = 'app/src/test/kotlin/com/acme/core';

function ktFile(pkg, imports, name) {
  return [`package com.acme.core.${pkg}`, '', ...imports.map((i) => `import com.acme.core.${i}`), '', `class ${name}`, ''].join('\n');
}

function ktBaseFiles() {
  return {
    [`${KT_CORE}/a/A.kt`]: ktFile('a', ['b.B'], 'A'),
    [`${KT_CORE}/b/B.kt`]: ktFile('b', ['c.C'], 'B'),
    [`${KT_CORE}/c/C.kt`]: ktFile('c', ['a.A'], 'C'),
    [`${KT_TEST_CORE}/a/ATest.kt`]: ktFile('a', ['a.A', 'testkit.Kit'], 'ATest'),
    [`${KT_TEST_CORE}/testkit/Kit.kt`]: ktFile('testkit', [], 'Kit'),
    'app/build.gradle.kts': 'plugins {\n  kotlin\n}\n',
  };
}

function buildSourceRoots() {
  return makeRepo('srcroots', [{ date: '2026-02-01', files: ktBaseFiles() }]);
}

function buildSourceRootsDeep() {
  return makeRepo('srcrootsdeep', [
    { date: '2026-02-01', files: { ...ktBaseFiles(), [`${KT_CORE}/a/x/AX.kt`]: ktFile('a.x', [], 'AX') } },
  ]);
}

function buildPluginTree() {
  return makeRepo('plugtree', [
    {
      date: '2026-02-01',
      files: {
        'tools/plug/hooks/h.mjs': "import { l } from '../lib/l.mjs';\nexport const h = l;\n",
        'tools/plug/lib/l.mjs': "import { h } from '../hooks/h.mjs';\nexport const l = h;\n",
        'tools/plug/hooks/solo.mjs': 'export const solo = 1;\n',
        'tools/plug/README.md': 'plug\n  notes\n',
        'docs/x.md': 'docs\n  notes\n',
      },
    },
  ]);
}

const nodeIds = (m) => m.nodes.map((n) => n.id).sort();
const edgeKeys = (m) => m.edges.map((e) => `${e.from} -> ${e.to} x${e.count}`).sort();

const MAIN_A = `${KT_CORE}/a`;
const MAIN_B = `${KT_CORE}/b`;
const MAIN_C = `${KT_CORE}/c`;
const TEST_A = `${KT_TEST_CORE}/a`;
const TEST_KIT = `${KT_TEST_CORE}/testkit`;

test('S11: --paths . on a source-root layout bases modules on the source roots, so the 3-cycle shows and test code is its own modules', () => {
  const repo = once('srcroots', buildSourceRoots);
  const { json } = metrics(repo, { paths: '.' });
  const m = json.modules;
  assert.equal(m.depth, 2);
  assert.deepEqual(m.cycles, [[MAIN_A, MAIN_B, MAIN_C]]);
  assert.deepEqual(nodeIds(m), ['app', MAIN_A, MAIN_B, MAIN_C, TEST_A, TEST_KIT].sort());
  assert.deepEqual(edgeKeys(m), [
    `${MAIN_A} -> ${MAIN_B} x1`,
    `${MAIN_B} -> ${MAIN_C} x1`,
    `${MAIN_C} -> ${MAIN_A} x1`,
    `${TEST_A} -> ${MAIN_A} x1`,
    `${TEST_A} -> ${TEST_KIT} x1`,
  ].sort());
  assert.equal(m.unresolved, 0);
});

test('S12: --paths on the package directory itself gives the same cycle', () => {
  const repo = once('srcroots', buildSourceRoots);
  const { json } = metrics(repo, { paths: KT_CORE });
  assert.deepEqual(json.modules.cycles, [[MAIN_A, MAIN_B, MAIN_C]]);
  assert.deepEqual(nodeIds(json.modules), [MAIN_A, MAIN_B, MAIN_C]);
});

test('S13: relative languages group by connected import components; a file in a group directory and a README join its module, a tree beyond every group keeps the entry base', () => {
  const repo = once('plugtree', buildPluginTree);
  const { json } = metrics(repo, { paths: '.' });
  const m = json.modules;
  assert.deepEqual(m.cycles, [['tools/plug/hooks', 'tools/plug/lib']]);
  assert.deepEqual(nodeIds(m), ['docs', 'tools/plug', 'tools/plug/hooks', 'tools/plug/lib']);
  const files = Object.fromEntries(m.nodes.map((n) => [n.id, n.files]));
  // h.mjs and solo.mjs share tools/plug/hooks; README.md sits in the group base itself; x.md has no group
  assert.deepEqual(files, { docs: 1, 'tools/plug': 1, 'tools/plug/hooks': 2, 'tools/plug/lib': 1 });
});

test('S14: --module-depth counts segments below the derived base: depth 1 folds a/x into a, depth 2 keeps a/x', () => {
  const repo = once('srcrootsdeep', buildSourceRootsDeep);
  const one = metrics(repo, { paths: '.', extra: ['--module-depth', '1'] }).json.modules;
  assert.equal(one.depth, 1);
  assert.deepEqual(nodeIds(one), ['app', MAIN_A, MAIN_B, MAIN_C, TEST_A, TEST_KIT].sort());
  assert.deepEqual(one.cycles, [[MAIN_A, MAIN_B, MAIN_C]]);
  const two = metrics(repo, { paths: '.', extra: ['--module-depth', '2'] }).json.modules;
  assert.deepEqual(nodeIds(two), ['app', MAIN_A, `${MAIN_A}/x`, MAIN_B, MAIN_C, TEST_A, TEST_KIT].sort());
  assert.deepEqual(two.cycles, [[MAIN_A, MAIN_B, MAIN_C]]);
  const ax = two.nodes.find((n) => n.id === `${MAIN_A}/x`);
  assert.equal(ax.files, 1);
});

test('probe: a trailing slash and a ./ prefix on --paths give the same modules as the bare entry', () => {
  const repo = once('srcroots', buildSourceRoots);
  const bare = metrics(repo, { paths: KT_CORE }).json.modules;
  const slash = metrics(repo, { paths: `${KT_CORE}/` }).json.modules;
  const dot = metrics(repo, { paths: `./${KT_CORE}` }).json.modules;
  assert.deepEqual(slash, bare);
  assert.deepEqual(dot, bare);
});

test('probe: the module graph does not depend on how the same tree is named in --paths (. versus the app directory)', () => {
  const repo = once('srcroots', buildSourceRoots);
  const all = metrics(repo, { paths: '.' }).json.modules;
  const app = metrics(repo, { paths: 'app' }).json.modules;
  assert.deepEqual(app.cycles, all.cycles);
  assert.deepEqual(nodeIds(app), nodeIds(all));
});

// ------------------------------------------- dotted Python imports and fixture trees (item c32d302b)
//
// Oracle: the item's task-scope decisions 1 and 2, hand-derived on each fixture. A dotted import
// ('from .b import x') joins the connected-group bases like a JS relative import; a file with a fixtures or
// __fixtures__ directory segment (any case) is kept in files with module null and stays out of the graph.

function buildPythonDotted() {
  return makeRepo('pydotted', [
    {
      date: '2026-02-01',
      files: {
        'svc/core/pkg/a.py': 'from .b import x\nfrom ..util import y\n',
        'svc/core/pkg/b.py': 'x = 1\n',
        'svc/core/util.py': 'y = 2\n',
        'svc/core/pkg2/c.py': 'from ..pkg import b\n',
        'docs/x.md': 'docs\n  notes\n',
      },
    },
  ]);
}

function buildFixtureTrees() {
  return makeRepo('fixtrees', [
    {
      date: '2026-02-01',
      files: {
        'lib/a/x.mjs': "import { y } from '../b/y.mjs';\nexport const x = y;\n",
        'lib/b/y.mjs': 'export const y = 1;\n',
        'lib/b/fixtures.mjs': 'export const f = 1;\n',
        // A file named exactly fixtures is not a fixture tree: only a directory segment marks one.
        'lib/b/fixtures': 'plain text\n',
        'tests/fixtures/proj/src/p/q.mjs': "import { r } from '../r/r.mjs';\nexport const q = r;\n",
        'tests/fixtures/proj/src/r/r.mjs': 'export const r = 1;\n',
        'tests/__Fixtures__/z.mjs': "import { x } from '../../lib/a/x.mjs';\nexport const z = x;\n",
        'tests/t.test.mjs':
          "import { x } from '../lib/a/x.mjs';\nimport { q } from './fixtures/proj/src/p/q.mjs';\nimport { f } from '../lib/b/fixtures.mjs';\nexport const t = [x, q, f];\n",
      },
    },
  ]);
}

test('S15: dotted Python imports join the connected-group bases', () => {
  const repo = once('pydotted', buildPythonDotted);
  const { json } = metrics(repo, { paths: '.' });
  const m = json.modules;
  assert.deepEqual(nodeIds(m), ['docs', 'svc/core', 'svc/core/pkg', 'svc/core/pkg2']);
  assert.deepEqual(edgeKeys(m), ['svc/core/pkg -> svc/core x1', 'svc/core/pkg2 -> svc/core/pkg x1']);
  assert.equal(m.unresolved, 0);
  const f = byPath(json);
  assert.equal(f['svc/core/pkg/a.py'].module, 'svc/core/pkg');
  assert.equal(f['svc/core/pkg/b.py'].module, 'svc/core/pkg');
  assert.equal(f['svc/core/pkg2/c.py'].module, 'svc/core/pkg2');
  assert.equal(f['svc/core/util.py'].module, 'svc/core');
});

test('S16: files under a fixtures or __fixtures__ directory stay in files with module null and out of the graph', () => {
  const repo = once('fixtrees', buildFixtureTrees);
  const { json } = metrics(repo, { paths: '.' });
  const m = json.modules;
  assert.deepEqual(nodeIds(m), ['lib/a', 'lib/b', 'tests']);
  assert.deepEqual(edgeKeys(m), ['lib/a -> lib/b x1', 'tests -> lib/a x1', 'tests -> lib/b x1']);
  assert.equal(m.unresolved, 0);
  assert.deepEqual(Object.fromEntries(m.nodes.map((n) => [n.id, n.files])), { 'lib/a': 1, 'lib/b': 3, tests: 1 });
  assert.equal(json.files.length, 8);
  const f = byPath(json);
  for (const p of ['tests/fixtures/proj/src/p/q.mjs', 'tests/fixtures/proj/src/r/r.mjs', 'tests/__Fixtures__/z.mjs']) {
    assert.equal(f[p].module, null, p);
  }
  assert.equal(f['lib/b/fixtures.mjs'].module, 'lib/b');
  assert.equal(f['lib/b/fixtures'].module, 'lib/b');
});

// S17: a failed or empty `git rev-parse --show-toplevel` refuses; it never reads as the working directory.
// The seam is a --import preload that wraps child_process.spawnSync for that one git call.
function toplevelSeam(mode) {
  const file = path.join(workRoot, 'toplevel-seam.mjs');
  writeFileSync(file, [
    "import cp from 'node:child_process';",
    "import { syncBuiltinESMExports } from 'node:module';",
    'const real = cp.spawnSync;',
    'cp.spawnSync = (cmd, args, opts) => {',
    "  if (cmd === 'git' && Array.isArray(args) && args.includes('--show-toplevel')) {",
    "    return process.env.SEAM_TOPLEVEL === 'fail'",
    "      ? { status: 128, stdout: '', stderr: 'fatal', error: undefined }",
    "      : { status: 0, stdout: process.env.SEAM_TOPLEVEL === 'blank' ? '   ' : '', stderr: '', error: undefined };",
    '  }',
    '  return real(cmd, args, opts);',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
  return { ...baseEnv, SEAM_TOPLEVEL: mode, NODE_OPTIONS: `--import=${pathToFileURL(file).href}` };
}

for (const mode of ['fail', 'empty', 'blank']) {
  test(`S17: a show-toplevel that ${mode === 'fail' ? 'exits non-zero' : mode === 'empty' ? 'prints nothing' : 'prints only whitespace'} exits 2 naming the root, even with the root as the working directory`, () => {
    const repo = once('pydotted', buildPythonDotted);
    const out = path.join(workRoot, 'out', `toplevel-${mode}.json`);
    const r = spawnSync(process.execPath, [
      CLI, '--root', repo.dir, '--paths', '.', '--since', '2026-01-01', '--recent', '2026-06-01', '--out', out,
    ], { env: toplevelSeam(mode), encoding: 'utf8', cwd: repo.dir, timeout: 120000 });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, '');
    assert.ok(r.stderr.includes(`git top level could not be determined for --root ${repo.dir}`), r.stderr);
    assert.equal(existsSync(out), false);
  });
}

// ---------------------------------------------------------------- literals and comments (item 4d232575)
// Braces, branch tokens, comment openers and function headers inside strings, templates, regexes
// and comments are not code. One file per scenario; one metrics run. fn = [name, line, length, branches].

const lines = (...ls) => `${ls.join('\n')}\n`;
const fnRows = (f) => f.topFunctions.map((t) => [t.name, t.line, t.length, t.branches]);

function buildLiterals() {
  return makeRepo('literals', [
    {
      date: '2026-03-01',
      files: {
        'lit/brace.js': lines(
          'function a() {',
          '  const i = text.indexOf("{");',
          '  return i;',
          '}',
          'function b() {',
          '  return 1;',
          '}',
        ),
        'lit/glob.js': lines(
          'function c(lead) {',
          "  if (lead.startsWith('/**')) return 1;",
          '  return 0;',
          '}',
          'function d() {',
          '  return 2;',
          '}',
        ),
        'lit/template.js': lines(
          'function e(x) {',
          "  const s = `{ ${x ? `}` : '{'} {{`;",
          '  return s;',
          '}',
          'function f() { return 0; }',
        ),
        'lit/regex.js': lines(
          'function g(s, n) {',
          '  const a = s.replace(/\\{+/g, "");',
          '  const o = { v: n / 2 };',
          '  if (/}/.test(s)) return o;',
          "  return /[/}]/.test(s) ? a : '';",
          '}',
        ),
        'lit/comment.js': lines(
          'function h(t) {',
          String.raw`  /* it's } here */ const s = "a\"{";`,
          "  let y = 1; // don't { count",
          String.raw`  if (t === '\\') {`,
          '    y = 2;',
          '  }',
          '  return s + y;',
          '}',
        ),
        'lit/fake.js': lines(
          'const t = `',
          'function fake() {',
          '`;',
          'function real() {',
          '  return 1;',
          '}',
        ),
        'lit/branches.js': lines("const s = 'if && ||'; // while", 'const n = 1;'),
        'lit/K.kt': lines(
          'fun j(x: Int): String {',
          '    val a = """} ${x} "}" """',
          "    val c = '{'",
          '    return a + c',
          '}',
        ),
        'lit/m.rb': lines('def m(x)', '  puts "the end #{x}"', '  x # do it', 'end'),
        'lit/unterminated.js': lines("const q = 'it", 'function z() {', '  return 1;', '}'),
        'lit/chars.rs': lines(
          'fn a(c: char) -> bool {',
          `    c == '"'`,
          '}',
          "fn b<'a>(x: &'a str) -> char {",
          String.raw`    let _q = '\''; '{'`,
          '}',
          'fn c() -> char {',
          String.raw`    let _n = '\n'; let _x = '\x7F'; '\u{7B}'`,
          '}',
        ),
        'lit/list.jsx': lines(
          'function A(items) {',
          '  return (',
          '    <ul>{items.map((i) => <li>{i}</li>)}</ul>',
          '  );',
          '}',
          'function B() {',
          '  return 1;',
          '}',
        ),
      },
    },
  ]);
}

const lit = (name) => byPath(metrics(once('literals', buildLiterals), { paths: 'lit' }).json)[`lit/${name}`];

test('L1: a brace in a string does not move a function end', () => {
  assert.deepEqual(fnRows(lit('brace.js')), [['a', 1, 4, 0], ['b', 5, 3, 0]]);
});

test('L2: a comment opener in a string does not drop the lines after it', () => {
  const f = lit('glob.js');
  assert.equal(f.loc, 7);
  assert.equal(f.branchComplexity, 1);
  assert.deepEqual(fnRows(f), [['c', 1, 4, 1], ['d', 5, 3, 0]]);
});

test('L3: nested templates and interpolations keep their braces out of the count', () => {
  assert.deepEqual(fnRows(lit('template.js')), [['e', 1, 4, 0], ['f', 5, 1, 0]]);
});

test('L4: braces in regex literals are not counted and division is not a regex', () => {
  assert.deepEqual(fnRows(lit('regex.js')), [['g', 1, 6, 1]]);
});

test('L5: quotes and braces in comments, and comment openers after a block comment, are inert', () => {
  const f = lit('comment.js');
  assert.equal(f.loc, 8);
  assert.deepEqual(fnRows(f), [['h', 1, 8, 1]]);
});

test('L6: a function header inside a template literal is not a function', () => {
  const f = lit('fake.js');
  assert.equal(f.loc, 6);
  assert.deepEqual(fnRows(f), [['real', 4, 3, 0]]);
});

test('L7: branch tokens in strings and trailing comments are not branches', () => {
  assert.equal(lit('branches.js').branchComplexity, 0);
});

test('L8: Kotlin raw strings, interpolations and char literals', () => {
  assert.deepEqual(fnRows(lit('K.kt')), [['j', 1, 5, 0]]);
});

test('L9: Ruby end and do in strings and comments do not move the end', () => {
  const f = lit('m.rb');
  assert.deepEqual(fnRows(f).map((r) => r.slice(0, 3)), [['m', 1, 4]]);
});

test('L10: an unterminated single-line string does not swallow the next line', () => {
  const f = lit('unterminated.js');
  assert.equal(f.loc, 4);
  assert.deepEqual(fnRows(f), [['z', 2, 3, 0]]);
});

test('L11: Rust char literals are masked and lifetimes stay code', () => {
  assert.deepEqual(fnRows(lit('chars.rs')), [['a', 1, 3, 0], ['b', 4, 3, 0], ['c', 7, 3, 0]]);
});

test('L12: a JSX closing tag is not a regex', () => {
  assert.deepEqual(fnRows(lit('list.jsx')), [['A', 1, 5, 0], ['B', 6, 3, 0]]);
});

test('L13: maskSource keeps the length and every line break of a CRLF file', async () => {
  const { maskSource } = await import('../lib/audit-metrics/mask.mjs');
  const { compileLang } = await import('../lib/audit-metrics/languages.mjs');
  const js = JSON.parse(readFileSync(SHIPPED_TABLE, 'utf8')).languages.find((l) => l.name === 'javascript');
  const text = [
    'const a = "x{"; // c {',
    '/* b',
    ' } */ const t = `',
    "${ y ? '}' : \"{\" } {",
    '`;',
    'const r = /}\\//g;',
    '',
  ].join('\r\n');
  const { code, withLiterals } = maskSource(text, compileLang(js));
  assert.equal(code.length, text.length);
  assert.equal(withLiterals.length, text.length);
  for (let i = 0; i < text.length; i++) {
    const br = text[i] === '\r' || text[i] === '\n';
    assert.equal(code[i] === text[i] && br, br, `code break at ${i}`);
    assert.equal(withLiterals[i] === text[i] && br, br, `withLiterals break at ${i}`);
    if (!br) {
      assert.ok(code[i] !== '\r' && code[i] !== '\n', `code adds a break at ${i}`);
      assert.ok(withLiterals[i] !== '\r' && withLiterals[i] !== '\n', `withLiterals adds a break at ${i}`);
    }
  }
  assert.ok(!code.includes('{') && !code.includes('}'), JSON.stringify(code));
});
