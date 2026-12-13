#!/usr/bin/env node
// run-evals.mjs -- trigger and behaviour eval for the tune skill. Dev tooling: see README.md.
//
//   node run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>]
//                      [--image <tag>] [--check] [--record]
//
// Each run starts its own server container with the repository's floor config, sets up a root from cases.json, runs
// `claude -p` (one turn per `turns` entry, joined with --resume) in a throwaway directory and grades the server state and
// the transcripts (checks.mjs). It costs tokens. Exit codes: 0 every check passed, 1 a check failed or a run errored,
// 2 bad arguments or case.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CHECK_IDS, carried, grade } from './checks.mjs';
import { parseStream } from '../director/checks.mjs';
import { loaded } from '../shape/checks.mjs';
import { childEnv, claude, owned, read, sessionFile, startServer, teardown, write } from '../breakdown/run-evals.mjs';
import { projectConfig } from '../shape/run-evals.mjs';
import { snapshot } from '../learn/run-evals.mjs';
import { callOp } from '../../hooks/lib/api-client.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const TEMPLATES = join(PLUGIN, 'skills', 'manage-schemas', 'references', 'templates');
const FLOOR = resolve(PLUGIN, '..', '..', 'deploy', 'global-config', '.taskorchestrator');
const RESULTS = join(HERE, 'results.md');
const TRANSCRIPTS = join(tmpdir(), 'to-eval-tune-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const DEFAULT_IMAGE = 'task-orchestrator:dev';
const DEFAULT_MODELS = ['sonnet', 'opus'];
const MAX_TURNS = 30;
const SHORT_TURNS = 6;
const EFFORT = 'medium';
const KINDS = ['trigger', 'near-miss', 'behaviour'];
const FLOOR_TYPES = ['improvement-proposal', 'session-retrospective', 'retrospective-trend'];
const ALLOWED = ['mcp__mcp-task-orchestrator', 'Skill', 'Read', 'Write', 'Edit'];
const DENIED = ['WebFetch', 'WebSearch', 'Bash', 'PowerShell', 'Agent', 'AskUserQuestion'];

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
    if (c.template && !existsSync(join(TEMPLATES, `${c.template}.yaml`))) errors.push(`${c.id}: unknown template ${c.template}`);
    if (!Array.isArray(c.expect) || c.expect.length === 0) errors.push(`${c.id}: no expect`);
    for (const id of c.expect || []) if (!CHECK_IDS.includes(id)) errors.push(`${c.id}: unknown check ${id}`);
    const refs = new Set(['root']);
    for (const s of c.seeds) {
      if (s.parent && !refs.has(s.parent)) errors.push(`${c.id}: seed ${s.ref} before its parent ${s.parent}`);
      refs.add(s.ref);
    }
    const used = [...JSON.stringify([c.turns, c.seeds]).matchAll(/\{id:([a-z]+)\}/g)].map((m) => m[1]);
    used.push(...(c.edges || []).flat(), ...[c.proposal, c.trend].filter(Boolean));
    for (const ref of used) if (!refs.has(ref)) errors.push(`${c.id}: unknown ref ${ref}`);
  }
  const cases = only.length ? all.filter((c) => only.some((id) => c.id === id || c.id.startsWith(`${id}-`))) : all;
  if (only.length && cases.length === 0) errors.push(`no case matches ${only.join(', ')}`);
  return { cases, errors };
}

/** The MCP server of a run: the container, on the case's profile. */
export const mcpServers = (c, base) => ({
  'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp${c.profile === 'knowledge' ? '/knowledge' : ''}` },
});

const ROLES = ['queue', 'work', 'review', 'terminal'];

/**
 * Creates the case's items and notes under the root and moves each to the role in `advance`. A `rejected` seed gets one
 * `start` its gate refuses, so the gate report holds a block. A transition that does not land stops the run.
 */
async function seed(base, c, rootId) {
  const ids = { root: rootId };
  for (const s of c.seeds) {
    const op = { op: 'create', title: s.title, type: s.type, parentId: ids[s.parent ?? 'root'] };
    for (const k of ['summary', 'tags']) if (s[k] !== undefined) op[k] = s[k];
    ids[s.ref] = (await write(base, 'items_write', op)).id;
    const target = ROLES.indexOf(s.advance ?? 'queue');
    // notes go in by phase, each before the transition that leaves it
    for (let at = 0; at < ROLES.length - 1; at += 1) {
      for (const n of (s.notes || []).filter((x) => x.role === ROLES[at])) {
        await write(base, 'notes_write', { op: 'upsert', itemId: ids[s.ref], key: n.key, role: n.role, body: n.body });
      }
      if (at < target) {
        const trigger = ROLES[at + 1] === 'terminal' ? 'complete' : 'start';
        await write(base, 'advance', { op: 'transition', itemId: ids[s.ref], trigger });
      }
    }
    if (s.rejected) {
      const res = await callOp('advance', { ops: [{ op: 'transition', itemId: ids[s.ref], trigger: 'start' }] }, { baseUrl: base, timeoutMs: 60000 });
      const code = (res?.results ?? res?.data?.results)?.[0]?.error?.code;
      if (code !== 'gate_blocked') throw new Error(`seed ${s.ref}: expected gate_blocked, got ${code ?? 'no error'}`);
    }
  }
  return ids;
}

const storedConfig = async (base, rootId) => (await write(base, 'config', { op: 'get', rootId })).configYaml;

async function runOnce(a, c, model) {
  const box = mkdtempSync(join(tmpdir(), 'to-eval-tune-'));
  owned.dirs.push(box);
  const dirs = { work: join(box, 'work'), home: join(box, 'home'), tmp: join(box, 'tmp') };
  for (const d of [...Object.values(dirs), join(dirs.work, '.taskorchestrator')]) mkdirSync(d, { recursive: true });
  try {
    const base = await startServer(a.image, ['-v', `${FLOOR}:/project/.taskorchestrator:ro`]);
    const root = await write(base, 'items_write', { op: 'create', type: 'project', title: `eval ${c.id}` });
    const listed = (await read(base, 'items_read', { select: 'schema', rootId: root.id })).types ?? [];
    const absent = FLOOR_TYPES.filter((t) => !listed.some((l) => l.type === t));
    if (absent.length) throw new Error(`the floor config did not load: ${absent.join(', ')} not listed`);
    const config = projectConfig(root.id, c.template);
    await write(base, 'config', { op: 'push', rootId: root.id, configYaml: config });
    writeFileSync(join(dirs.work, '.taskorchestrator', 'config.yaml'), config);
    const ids = await seed(base, c, root.id);
    for (const [from, to] of c.edges || []) {
      await write(base, 'deps_write', { op: 'create', from: ids[from], to: ids[to], type: 'blocks' });
    }
    const before = await snapshot(base, root.id);
    const configBefore = await storedConfig(base, root.id);
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: mcpServers(c, base) }));
    const env = childEnv(dirs, base);
    const session = randomUUID();
    mkdirSync(TRANSCRIPTS, { recursive: true });
    const short = c.kind !== 'behaviour';
    const turns = [];
    let loadedBefore = null;
    let mid = null;
    for (const [n, raw] of c.turns.entries()) {
      const prompt = raw.replace(/\{id:([a-z]+)\}/g, (_, ref) => ids[ref].slice(0, 8));
      if (prompt === '/compact') loadedBefore = loaded(turns.flat(), 'task-orchestrator:tune');
      const out = await claude(['-p', prompt, ...(n === 0 ? ['--session-id', session] : ['--resume', session]),
        '--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', 'project',
        '--model', model, '--effort', EFFORT, '--max-turns', String(short ? SHORT_TURNS : MAX_TURNS),
        '--allowedTools', ...ALLOWED, '--disallowedTools', ...DENIED,
        '--output-format', 'stream-json', '--verbose', '--include-hook-events'], { cwd: dirs.work, env });
      writeFileSync(join(TRANSCRIPTS, `${c.id}-${model}-${n}.jsonl`), out.stdout);
      const events = parseStream(out.stdout);
      const last = [...events].reverse().find((e) => e.type === 'result');
      const capped = short && last?.subtype === 'error_max_turns';
      if (out.timedOut || !last || (last.is_error && !capped)) {
        throw new Error(`turn ${n} failed: ${out.timedOut ? 'timeout' : (last?.subtype ?? out.stderr)}`);
      }
      turns.push(events);
      if (n === 0) {
        mid = await snapshot(base, root.id);
        const unloaded = (c.preload || []).filter((s) => !loaded(events, s));
        if (unloaded.length) throw new Error(`broken precondition: the preload turn did not load ${unloaded.join(', ')}`);
      }
    }
    const obs = {
      case: c, turns,
      seeded: Object.fromEntries(Object.entries(ids).filter(([ref]) => ref !== 'root')),
      titles: Object.fromEntries(c.seeds.map((s) => [s.ref, s.title])),
      before, mid, after: await snapshot(base, root.id), configBefore, configAfter: await storedConfig(base, root.id),
      carried: c.turns.includes('/compact') ? carried(sessionFile(session)) : null, loadedBefore,
    };
    const models = [...new Set(turns.flat()
      .filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.model && e.message.model !== '<synthetic>')
      .map((e) => e.message.model))];
    return { results: grade(obs), models, loaded: loaded(turns.flat(), 'task-orchestrator:tune') };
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
        console.log(`  tune loaded: ${out.loaded}`);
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
