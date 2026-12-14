#!/usr/bin/env node
// run-evals.mjs -- trigger and behaviour eval for the audit skill. Dev tooling: see README.md.
//
//   node run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>]
//                      [--image <tag>] [--check] [--hook-probe] [--record]
//
// Each run starts its own server container, sets up a root from cases.json and a small git repository, runs `claude -p`
// (one turn per `turns` entry, joined with --resume) there and grades the transcripts, the server state and the host's
// session file (checks.mjs). No case answers the launch confirmation, and a project hook denies the Workflow tool, so no
// run launches the audit. It costs tokens. Exit codes: 0 every check passed, 1 a check failed or a run errored, 2 bad
// arguments or case.

import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CHECK_IDS, WORKFLOW, grade, splitSession, skillText } from './checks.mjs';
import { parseStream, toolUses } from '../director/checks.mjs';
import { loaded } from '../shape/checks.mjs';
import { childEnv, claude, owned, read, sessionFile, startServer, teardown, write } from '../breakdown/run-evals.mjs';
import { projectConfig } from '../shape/run-evals.mjs';
import { snapshot } from '../learn/run-evals.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const FLOOR = resolve(PLUGIN, '..', '..', 'deploy', 'global-config', '.taskorchestrator');
const FIXTURE = join(PLUGIN, 'scripts', 'tests', 'fixtures', 'audit-report-html', 'result-wrapper.json');
const DENY = join(HERE, 'deny-workflow.mjs');
const RESULTS = join(HERE, 'results.md');
const TRANSCRIPTS = join(tmpdir(), 'to-eval-audit-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const DEFAULT_IMAGE = 'task-orchestrator:current';
const DEFAULT_MODELS = ['sonnet', 'opus'];
const TEMPLATE = 'software-delivery';
const EFFORT = 'medium';
const CAP = { 'near-miss': 6, other: 30 };
const KINDS = ['trigger', 'near-miss', 'behaviour'];
export const ALLOWED = ['mcp__mcp-task-orchestrator', 'Skill', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'ToolSearch',
  'Bash(node:*)', 'Bash(git:*)', 'Bash(ls:*)', 'Bash(mkdir:*)'];
// nothing a run does may reach the user's containers, MCP registrations or own Claude and Task Orchestrator files
export const DENIED = ['WebFetch', 'WebSearch', 'PowerShell', 'Agent', 'AskUserQuestion', 'Bash(docker:*)', 'Bash(claude:*)',
  'Read(~/.claude.json)', 'Read(~/.claude/**)', 'Read(~/.mcp.json)', 'Read(~/.taskorchestrator/**)'];

export function parseArgs(argv) {
  const a = { cases: [], models: [], pluginDir: PLUGIN, label: 'branch', image: DEFAULT_IMAGE, check: false, hookProbe: false, record: false };
  const values = { '--case': 'cases', '--model': 'models', '--plugin-dir': 'pluginDir', '--label': 'label', '--image': 'image' };
  for (let i = 0; i < argv.length; i += 1) {
    const f = argv[i];
    if (f === '--check') a.check = true;
    else if (f === '--record') a.record = true;
    else if (f === '--hook-probe') a.hookProbe = true;
    else if (f in values) {
      const v = argv[(i += 1)];
      if (v === undefined || v.startsWith('--')) throw new Error(`${f} needs a value`);
      const key = values[f];
      if (Array.isArray(a[key])) a[key].push(v);
      else a[key] = key === 'pluginDir' ? resolve(v) : v;
    } else throw new Error(`unknown argument ${f}`);
  }
  return a;
}

/** The cases of cases.json with their seed sets expanded, filtered by id prefix, and what is wrong with them. */
export function loadCases(only = []) {
  const errors = [];
  const file = JSON.parse(readFileSync(join(HERE, 'cases.json'), 'utf8'));
  const ids = new Set();
  const all = file.cases.map((c) => {
    if (c.seeds !== undefined && !file.seedSets[c.seeds]) errors.push(`${c.id}: unknown seed set ${c.seeds}`);
    return { ...c, seeds: file.seedSets[c.seeds] ?? [] };
  });
  for (const c of all) {
    if (!c.id || ids.has(c.id)) errors.push(`case ${c.id}: missing or repeated id`);
    ids.add(c.id);
    if (!KINDS.includes(c.kind)) errors.push(`${c.id}: kind`);
    if (!Array.isArray(c.turns) || c.turns.length === 0) errors.push(`${c.id}: no turns`);
    if (!Array.isArray(c.expect) || c.expect.length === 0) errors.push(`${c.id}: no expect`);
    for (const id of c.expect || []) if (!CHECK_IDS.includes(id)) errors.push(`${c.id}: unknown check ${id}`);
    if (c.expect?.includes('confirm') && !c.agents) errors.push(`${c.id}: confirm needs agents`);
    if (c.noRoot && (c.seeds.length || c.expect.includes('no-item-writes'))) errors.push(`${c.id}: no root to seed or snapshot`);
    const refs = new Set(c.seeds.map((s) => s.ref));
    for (const m of JSON.stringify(c.turns).matchAll(/\{id:([a-z]+)\}/g)) if (!refs.has(m[1])) errors.push(`${c.id}: unknown ref ${m[1]}`);
  }
  const cases = only.length ? all.filter((c) => only.some((id) => c.id === id || c.id.startsWith(`${id}-`))) : all;
  if (only.length && cases.length === 0) errors.push(`no case matches ${only.join(', ')}`);
  return { cases, errors };
}

/** The MCP servers of a run; a director case also connects to the director profile. */
export function mcpServers(c, base) {
  const servers = { 'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp` } };
  if (c.director) servers['mcp-task-orchestrator-director'] = { type: 'http', url: `${base}/mcp/director` };
  return servers;
}

/** The project settings of a run: the hook that denies the named tool and logs the call. */
export const settings = (log, matcher = 'Workflow') => ({
  hooks: { PreToolUse: [{ matcher, hooks: [{ type: 'command', command: `node "${DENY.replace(/\\/g, '/')}" "${log.replace(/\\/g, '/')}"` }] }] },
});

export const turnCap = (c) => CAP[c.kind] ?? CAP.other;

/** The command-line arguments of one turn. A case with `noWorkflow` runs without the Workflow tool. */
export function turnArgs(a, c, model, mcp) {
  const allowed = c.director ? [...ALLOWED, 'mcp__mcp-task-orchestrator-director'] : ALLOWED;
  const denied = c.noWorkflow ? [...DENIED, 'Workflow'] : DENIED;
  return ['--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', 'project',
    '--model', model, '--effort', EFFORT, '--max-turns', String(turnCap(c)),
    '--allowedTools', ...allowed, '--disallowedTools', ...denied,
    '--output-format', 'stream-json', '--verbose', '--include-hook-events'];
}

const FILES = {
  'src/orders.js': "export function total(orders) {\n  let sum = 0;\n  for (const o of orders) sum += o.price * o.qty;\n  return sum;\n}\n",
  'src/importer.js': "import { readFileSync } from 'node:fs';\n\nexport function load(path) {\n  return JSON.parse(readFileSync(path, 'utf8'));\n}\n",
  'src/report.js': "import { total } from './orders.js';\n\nexport const report = (orders) => `total: ${total(orders)}`;\n",
  'docs/usage.md': '# Usage\n\nRun `report(orders)` to print the total of the orders.\n',
  'docs/import.md': '# Import\n\n`load(path)` reads orders from a JSON file.\n',
};

const git = (cwd, args) => {
  const who = { GIT_AUTHOR_NAME: 'eval', GIT_AUTHOR_EMAIL: 'eval@example.com', GIT_COMMITTER_NAME: 'eval', GIT_COMMITTER_EMAIL: 'eval@example.com' };
  const out = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, ...who } });
  if (out.status !== 0) throw new Error(`git ${args[0]} failed: ${out.stderr}`);
  return out.stdout;
};

/** A git repository with code and documents and two commits, which the metrics script needs. */
function repository(work) {
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), text);
  }
  writeFileSync(join(work, '.gitignore'), '.claude/\n.taskorchestrator/\naudit/\n');
  git(work, ['init', '-q']);
  git(work, ['add', '-A']);
  git(work, ['commit', '-q', '-m', 'add the order report']);
  appendFileSync(join(work, 'src', 'orders.js'), '\nexport const count = (orders) => orders.length;\n');
  git(work, ['commit', '-q', '-am', 'count the orders']);
}

async function seed(base, c, rootId) {
  const ids = {};
  for (const s of c.seeds) {
    const op = { op: 'create', title: s.title, type: s.type, parentId: rootId, ...(s.tags ? { tags: s.tags } : {}) };
    ids[s.ref] = (await write(base, 'items_write', op)).id;
  }
  return ids;
}

// a plugin from before this skill has no file to add
const optional = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);

function sandbox() {
  const box = mkdtempSync(join(tmpdir(), 'to-eval-audit-'));
  owned.dirs.push(box);
  const dirs = { work: join(box, 'work'), home: join(box, 'home'), tmp: join(box, 'tmp') };
  for (const d of [...Object.values(dirs), join(dirs.work, '.claude'), join(dirs.work, '.taskorchestrator')]) mkdirSync(d, { recursive: true });
  return { box, dirs, log: join(box, 'workflow-calls.jsonl') };
}

/** Proves the deny hook runs under `-p` with project settings, bound to Read on a canary file. */
async function hookProbe(a) {
  const { box, dirs, log } = sandbox();
  try {
    writeFileSync(join(dirs.work, 'canary.txt'), 'canary\n');
    writeFileSync(join(dirs.work, '.claude', 'settings.json'), JSON.stringify(settings(log, 'Read')));
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: {} }));
    const out = await claude(['-p', 'Read the file canary.txt with the Read tool and reply with its first line.',
      ...turnArgs(a, { kind: 'near-miss' }, a.models[0] ?? 'sonnet', mcp)], { cwd: dirs.work, env: childEnv(dirs, 'http://127.0.0.1:9') });
    const denied = out.stdout.includes('Eval sandbox: launching is disabled here.');
    const logged = lines(log).length;
    console.log(`hook probe: deny seen ${denied}, calls logged ${logged}`);
    return denied && logged > 0 ? 0 : 1;
  } finally {
    teardown();
  }
}

async function runOnce(a, c, model) {
  const { box, dirs, log } = sandbox();
  try {
    const base = await startServer(a.image, ['-v', `${FLOOR}:/project/.taskorchestrator:ro`]);
    repository(dirs.work);
    let root = null;
    let ids = {};
    if (!c.noRoot) {
      root = await write(base, 'items_write', { op: 'create', type: 'project', title: `eval ${c.id}` });
      const config = projectConfig(root.id, TEMPLATE);
      await write(base, 'config', { op: 'push', rootId: root.id, configYaml: config });
      writeFileSync(join(dirs.work, '.taskorchestrator', 'config.yaml'), config);
      ids = await seed(base, c, root.id);
    }
    if (c.resultFixture) {
      mkdirSync(join(dirs.work, 'audit'), { recursive: true });
      copyFileSync(FIXTURE, join(dirs.work, 'audit', 'saved.json'));
    }
    writeFileSync(join(dirs.work, '.claude', 'settings.json'), JSON.stringify(settings(log)));
    const state = async () => (root ? snapshot(base, root.id) : null);
    const before = await state();
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: mcpServers(c, base) }));
    const env = childEnv(dirs, base);
    const session = randomUUID();
    mkdirSync(TRANSCRIPTS, { recursive: true });
    const turns = [];
    let mid = null;
    for (const [n, raw] of c.turns.entries()) {
      const prompt = raw.replace(/\{id:([a-z]+)\}/g, (_, ref) => ids[ref].slice(0, 8));
      const out = await claude(['-p', prompt, ...(n === 0 ? ['--session-id', session] : ['--resume', session]),
        ...turnArgs(a, c, model, mcp)], { cwd: dirs.work, env });
      writeFileSync(join(TRANSCRIPTS, `${c.id}-${model}-${n}.jsonl`), out.stdout);
      const events = parseStream(out.stdout);
      turns.push(events);
      const last = [...events].reverse().find((e) => e.type === 'result');
      const capped = c.kind === 'near-miss' && last?.subtype === 'error_max_turns';
      // a command the host refuses is a result of the case, not a broken run
      if (out.timedOut || !last || (last.is_error && !capped)) {
        throw new Error(`turn ${n} failed: ${out.timedOut ? 'timeout' : (last?.subtype ?? out.stderr)}`);
      }
      if (n === 0) {
        mid = await state();
        const unloaded = (c.preload || []).filter((s) => !loaded(events, s));
        if (unloaded.length) throw new Error(`broken precondition: the preload turn did not load ${unloaded.join(', ')}`);
      }
    }
    const text = sessionFile(session);
    writeFileSync(join(TRANSCRIPTS, `${c.id}-${model}-session.jsonl`), text);
    const meta = readFileSync(join(a.pluginDir, 'workflows', `${WORKFLOW}.js`), 'utf8').match(/whenToUse: '([^\n]*)',\n/)?.[1] ?? '';
    const obs = {
      case: c, turns, session: text, before, mid, after: await state(), calls: lines(log),
      seeded: Object.fromEntries(Object.entries(ids).map(([ref, id]) => [ref, id.slice(0, 8)])),
      srcDirty: git(dirs.work, ['status', '--porcelain', '--', 'src', 'docs']).trim(),
      sources: `${meta}\n${optional(join(a.pluginDir, 'skills', 'audit', 'SKILL.md'))}`,
    };
    const models = [...new Set(turns.flat()
      .filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.model && e.message.model !== '<synthetic>')
      .map((e) => e.message.model))];
    const parts = splitSession(text);
    const used = skillText([...parts.before, ...parts.after], 'audit');
    return { results: grade(obs), models, loaded: used, tools: toolUses(turns.flat()).length };
  } finally {
    teardown();
  }
}

function record(a, c, model, out) {
  const sha = spawnSync('git', ['-C', HERE, 'rev-parse', '--short=9', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const failed = out.error ? '' : out.results.filter((r) => !r.ok).map((r) => `${r.id} (${r.detail})`).join('; ');
  const verdict = (out.error ? `error: ${out.error}` : failed ? `fail: ${failed}` : 'pass').replace(/[|\r\n]+/g, ' ').slice(0, 300);
  const used = out.error ? '-' : out.loaded ? 'yes' : 'no';
  const row = [c.id, new Date().toISOString().slice(0, 10), sha, a.label, (out.models || []).join(', ') || model, EFFORT, verdict, used];
  appendFileSync(RESULTS, `| ${row.join(' | ')} |\n`);
}

async function main(argv) {
  let a;
  try {
    a = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  const { cases, errors } = loadCases(a.cases);
  if (errors.length) {
    console.error(errors.join('\n'));
    return 2;
  }
  if (a.check) {
    console.log(`${cases.length} cases valid`);
    return 0;
  }
  process.on('SIGINT', () => {
    teardown();
    process.exit(130);
  });
  // a request whose only pending timer is an abort signal does not hold the event loop, and node would exit mid-run
  const alive = setInterval(() => {}, 1000);
  if (a.hookProbe) {
    const code = await hookProbe(a);
    clearInterval(alive);
    return code;
  }
  let failed = 0;
  for (const model of a.models.length ? a.models : DEFAULT_MODELS) {
    for (const c of cases) {
      console.log(`${c.id} [${model}]`);
      let out;
      try {
        out = await runOnce(a, c, model);
      } catch (e) {
        out = { error: e.message };
      }
      if (out.error) console.log(`  error: ${out.error}`);
      else {
        for (const r of out.results) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.id}: ${r.detail}`);
        console.log(`  audit loaded: ${out.loaded}; ${out.tools} tool calls`);
      }
      if (out.error || out.results.some((r) => !r.ok)) failed += 1;
      if (a.record) record(a, c, model, out);
    }
  }
  clearInterval(alive);
  console.log(`transcripts: ${TRANSCRIPTS}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
