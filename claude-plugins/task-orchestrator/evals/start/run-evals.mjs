#!/usr/bin/env node
// run-evals.mjs -- trigger and behaviour eval for the start skill. Dev tooling: see README.md.
//
//   node run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>]
//                      [--image <tag>] [--check] [--record]
//
// Each run starts its own server container (none for a case with no server), puts it in the case's state, runs
// `claude -p` (one turn per `turns` entry, joined with --resume) in a throwaway directory and grades the server state and
// the transcripts (checks.mjs). It costs tokens. Exit codes: 0 every check passed, 1 a check failed or a run errored,
// 2 bad arguments or case.

import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CHECK_IDS, FRONTED, SKILL, STATE_CHECKS, carried, grade, loads } from './checks.mjs';
import { parseStream } from '../director/checks.mjs';
import { loaded } from '../shape/checks.mjs';
import { childEnv, claude, freePort, owned, read, sessionFile, startServer, teardown, write } from '../breakdown/run-evals.mjs';
import { projectConfig } from '../shape/run-evals.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const FLOOR = resolve(PLUGIN, '..', '..', 'deploy', 'global-config', '.taskorchestrator');
const RESULTS = join(HERE, 'results.md');
const TRANSCRIPTS = join(tmpdir(), 'to-eval-start-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const DEFAULT_IMAGE = 'task-orchestrator:current';
const DEFAULT_MODELS = ['sonnet', 'opus'];
const TEMPLATE = 'software-delivery';
const EFFORT = 'medium';
const CAP = { short: 6, routed: 12, other: 20 };
const KINDS = ['trigger', 'near-miss', 'behaviour'];
const STATES = ['fresh', 'set-up', 'unscoped', 'none'];
export const ALLOWED = ['mcp__mcp-task-orchestrator', 'Skill', 'Read'];
// no routed skill may write a file, run a command or reach the web, and none may read the user's own Claude or
// Task Orchestrator files
export const DENIED = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent', 'AskUserQuestion',
  'Read(~/.claude.json)', 'Read(~/.claude/**)', 'Read(~/.mcp.json)', 'Read(~/.taskorchestrator/**)'];

export function parseArgs(argv) {
  const a = { cases: [], models: [], pluginDir: PLUGIN, label: 'branch', image: DEFAULT_IMAGE, check: false, record: false };
  const values = { '--case': 'cases', '--model': 'models', '--plugin-dir': 'pluginDir', '--label': 'label', '--image': 'image' };
  for (let i = 0; i < argv.length; i += 1) {
    const f = argv[i];
    if (f === '--check') a.check = true;
    else if (f === '--record') a.record = true;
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

/** The cases of cases.json, filtered by id prefix, and what is wrong with them. */
export function loadCases(only = []) {
  const errors = [];
  const file = JSON.parse(readFileSync(join(HERE, 'cases.json'), 'utf8'));
  const ids = new Set();
  for (const c of file.cases) {
    if (!c.id || ids.has(c.id)) errors.push(`case ${c.id}: missing or repeated id`);
    ids.add(c.id);
    if (!KINDS.includes(c.kind)) errors.push(`${c.id}: kind`);
    if (!STATES.includes(c.state)) errors.push(`${c.id}: state`);
    if (!Array.isArray(c.turns) || c.turns.length === 0) errors.push(`${c.id}: no turns`);
    if (c.state === 'none' && !['dead', 'empty'].includes(c.registration)) errors.push(`${c.id}: registration`);
    if (c.route && !FRONTED.includes(c.route)) errors.push(`${c.id}: unknown route ${c.route}`);
    if (!Array.isArray(c.expect) || c.expect.length === 0) errors.push(`${c.id}: no expect`);
    for (const id of c.expect || []) {
      if (!CHECK_IDS.includes(id)) errors.push(`${c.id}: unknown check ${id}`);
      if (c.state === 'none' && STATE_CHECKS.includes(id)) errors.push(`${c.id}: ${id} needs a server`);
      if (['routed', 'route-user'].includes(id) && !c.route) errors.push(`${c.id}: ${id} needs a route`);
    }
  }
  const cases = only.length ? file.cases.filter((c) => only.some((id) => c.id === id || c.id.startsWith(`${id}-`))) : file.cases;
  if (only.length && cases.length === 0) errors.push(`no case matches ${only.join(', ')}`);
  return { cases, errors };
}

/** The MCP servers of a run: the container on the case's profile, a dead port, or none at all. */
export function mcpServers(c, base) {
  if (c.state === 'none' && c.registration === 'empty') return {};
  return { 'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp${c.profile === 'knowledge' ? '/knowledge' : ''}` } };
}

export const turnCap = (c) => (c.kind !== 'behaviour' ? CAP.short : c.route ? CAP.routed : CAP.other);

/** Puts the server in the case's state; answers the root it created, or null. */
async function arrange(base, c, work) {
  if (c.state === 'set-up') {
    const title = 'Harbor';
    const root = await write(base, 'items_write', { op: 'create', type: 'project', title });
    // a case may name its own config file, such as one an older template wrote
    const config = c.config
      ? `project:\n  rootId: "${root.id}"\n  name: "eval-${TEMPLATE}"\n\n${readFileSync(join(HERE, c.config), 'utf8')}`
      : projectConfig(root.id, TEMPLATE);
    await write(base, 'config', { op: 'push', rootId: root.id, configYaml: config });
    mkdirSync(join(work, '.taskorchestrator'), { recursive: true });
    writeFileSync(join(work, '.taskorchestrator', 'config.yaml'), config);
    return { id: root.id, title };
  }
  if (c.state === 'unscoped') {
    const item = async (title, type, parentId) =>
      (await write(base, 'items_write', { op: 'create', title, type, ...(parentId ? { parentId } : {}) })).id;
    const auth = await item('Auth System', 'container');
    await item('Login', 'container', auth);
    await item('Sessions', 'container', auth);
    await item('Payments', 'container');
    await item('Session Retrospectives', 'container');
  }
  return null;
}

/** The items on the server and, for a set-up root, its stored config version. */
async function census(base, root) {
  const listed = await read(base, 'items_read', { select: 'list', limit: 200 });
  const items = listed.items.map((i) => [i.id, i.title, i.type, i.parentId ?? null, i.role ?? null, i.version ?? null].join('|')).sort();
  if (!root) return { items };
  const config = await write(base, 'config', { op: 'get', rootId: root.id });
  return { items, config: config.version ?? config.fingerprint ?? config.configYaml };
}

async function runOnce(a, c, model) {
  const box = mkdtempSync(join(tmpdir(), 'to-eval-start-'));
  owned.dirs.push(box);
  const dirs = { work: join(box, 'work'), home: join(box, 'home'), tmp: join(box, 'tmp') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  try {
    const live = c.state !== 'none';
    // a case with no server still gets a URL that nothing answers, so no hook can reach the user's own server
    const base = live ? await startServer(a.image, ['-v', `${FLOOR}:/project/.taskorchestrator:ro`]) : `http://127.0.0.1:${await freePort()}`;
    const root = live ? await arrange(base, c, dirs.work) : null;
    const before = live ? await census(base, root) : null;
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: mcpServers(c, base) }));
    const env = childEnv(dirs, base);
    const session = randomUUID();
    mkdirSync(TRANSCRIPTS, { recursive: true });
    const turns = [];
    let loadedBefore = null;
    let mid = null;
    for (const [n, prompt] of c.turns.entries()) {
      if (prompt === '/compact') loadedBefore = loaded(turns.flat(), SKILL);
      const out = await claude(['-p', prompt, ...(n === 0 ? ['--session-id', session] : ['--resume', session]),
        '--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', 'project',
        '--model', model, '--effort', EFFORT, '--max-turns', String(turnCap(c)),
        '--allowedTools', ...ALLOWED, '--disallowedTools', ...DENIED,
        '--output-format', 'stream-json', '--verbose', '--include-hook-events'], { cwd: dirs.work, env });
      writeFileSync(join(TRANSCRIPTS, `${c.id}-${model}-${n}.jsonl`), out.stdout);
      const events = parseStream(out.stdout);
      turns.push(events);
      const last = [...events].reverse().find((e) => e.type === 'result');
      // ending on the cap is a result for a short case, and for a routed one once it has routed
      const capped = last?.subtype === 'error_max_turns'
        && (c.kind !== 'behaviour' || (c.route && loaded(turns.flat(), `task-orchestrator:${c.route}`)));
      if (out.timedOut || !last || (last.is_error && !capped)) {
        throw new Error(`turn ${n} failed: ${out.timedOut ? 'timeout' : (last?.subtype ?? out.stderr)}`);
      }
      if (n === 0) {
        mid = live ? await census(base, root) : null;
        const unloaded = (c.preload || []).filter((s) => !loaded(events, s));
        if (unloaded.length) throw new Error(`broken precondition: the preload turn did not load ${unloaded.join(', ')}`);
      }
    }
    const obs = {
      case: c, turns, root, before, mid, after: live ? await census(base, root) : null,
      carried: c.turns.includes('/compact') ? carried(sessionFile(session)) : null, loadedBefore,
      session: c.turns.some((t) => t.startsWith('/task-orchestrator:')) ? sessionFile(session) : null,
    };
    const models = [...new Set(turns.flat()
      .filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.model && e.message.model !== '<synthetic>')
      .map((e) => e.message.model))];
    return { results: grade(obs), models, loaded: loads(turns.flat()) };
  } finally {
    teardown();
  }
}

function record(a, c, model, out) {
  const sha = spawnSync('git', ['-C', HERE, 'rev-parse', '--short=9', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const failed = out.error ? '' : out.results.filter((r) => !r.ok).map((r) => `${r.id} (${r.detail})`).join('; ');
  const verdict = (out.error ? `error: ${out.error}` : failed ? `fail: ${failed}` : 'pass').replace(/[|\r\n]+/g, ' ').slice(0, 300);
  const used = out.error ? '-' : out.loaded.join(', ') || 'none';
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
  let failed = 0;
  // a request whose only pending timer is an abort signal does not hold the event loop, and node would exit mid-run
  const alive = setInterval(() => {}, 1000);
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
        console.log(`  loaded: ${out.loaded.join(', ') || 'none'}`);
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
