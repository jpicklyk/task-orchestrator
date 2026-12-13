#!/usr/bin/env node
// run-evals.mjs -- trigger and behaviour eval for the shape skill. Dev tooling: see README.md.
//
//   node run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>]
//                      [--image <tag>] [--check] [--record]
//
// Each run starts its own server container, sets up a root from cases.json, runs `claude -p` (one turn per `turns`
// entry, joined with --resume) in a throwaway directory and grades the server state and the transcripts (checks.mjs).
// It costs tokens. Exit codes: 0 every check passed, 1 a check failed or a run errored, 2 bad arguments or case.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CHECK_IDS, carried, grade, loaded } from './checks.mjs';
import { parseStream } from '../director/checks.mjs';
import { childEnv, claude, owned, read, sessionFile, startServer, teardown, write } from '../breakdown/run-evals.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const TEMPLATES = join(PLUGIN, 'skills', 'manage-schemas', 'references', 'templates');
const RESULTS = join(HERE, 'results.md');
const TRANSCRIPTS = join(tmpdir(), 'to-eval-shape-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const DEFAULT_IMAGE = 'task-orchestrator:dev';
const DEFAULT_MODELS = ['sonnet', 'opus'];
const MAX_TURNS = 30;
const EFFORT = 'medium';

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
  const all = JSON.parse(readFileSync(join(HERE, 'cases.json'), 'utf8')).cases;
  const ids = new Set();
  for (const c of all) {
    if (!c.id || ids.has(c.id)) errors.push(`case ${c.id}: missing or repeated id`);
    ids.add(c.id);
    if (!['trigger', 'behaviour'].includes(c.kind)) errors.push(`${c.id}: kind`);
    if (!Array.isArray(c.turns) || c.turns.length === 0) errors.push(`${c.id}: no turns`);
    if (c.template && !existsSync(join(TEMPLATES, `${c.template}.yaml`))) errors.push(`${c.id}: unknown template ${c.template}`);
    else for (const from of Object.keys(c.rename || {})) {
      if (!c.template || !keyLine(from).test(templateText(c.template))) errors.push(`${c.id}: rename: no note key ${from}`);
    }
    if (!Array.isArray(c.expect) || c.expect.length === 0) errors.push(`${c.id}: no expect`);
    for (const id of c.expect || []) if (!CHECK_IDS.includes(id)) errors.push(`${c.id}: unknown check ${id}`);
    const refs = new Set(['root']);
    for (const s of c.seeds || []) {
      if (s.parent && !refs.has(s.parent)) errors.push(`${c.id}: seed ${s.ref} before its parent ${s.parent}`);
      refs.add(s.ref);
    }
    for (const m of JSON.stringify([c.turns, c.seeds]).matchAll(/\{id:([a-z]+)\}/g)) {
      if (!refs.has(m[1])) errors.push(`${c.id}: unknown ref ${m[1]}`);
    }
  }
  const cases = only.length ? all.filter((c) => only.some((id) => c.id === id || c.id.startsWith(`${id}-`))) : all;
  if (only.length && cases.length === 0) errors.push(`no case matches ${only.join(', ')}`);
  return { cases, errors };
}

const templateText = (template) => readFileSync(join(TEMPLATES, `${template}.yaml`), 'utf8').replace(/\r\n/g, '\n');
const keyLine = (key) => new RegExp(`^(\\s*- key: )${key}$`, 'gm');

/**
 * The config the run's directory holds: the setup template under this root, or the project block alone. `rename`
 * ({from: to}) renames note keys, so a case can show that a key is read from the schema and not remembered.
 */
export function projectConfig(rootId, template, rename = {}) {
  const head = `project:\n  rootId: "${rootId}"\n  name: "eval-${template ?? 'no-schema'}"\n`;
  if (!template) return head;
  const text = Object.entries(rename).reduce((t, [from, to]) => t.replace(keyLine(from), `$1${to}`), templateText(template));
  return `${head}\n${text}`;
}

/** The config the server itself holds: one schema with a lifecycle per type in `serverTypes`, and the root's type. */
export function serverConfig(types) {
  return `work_item_schemas:\n  project:\n    lifecycle: none\n    notes: []\n${types.map((t) => `  ${t}:\n    lifecycle: auto\n    notes: []\n`).join('')}`;
}

/** The `docker run` arguments that give the server that config; none for a case without `serverTypes`. */
function serverMount(c, box) {
  if (!c.serverTypes) return [];
  const dir = join(box, 'server', '.taskorchestrator');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.yaml'), serverConfig(c.serverTypes));
  return ['-v', `${dir}:/project/.taskorchestrator:ro`];
}

/** Stops the run unless the server's types really show in the root's list: the case would test nothing without them. */
async function requireServerTypes(base, rootId, types) {
  const listed = (await read(base, 'items_read', { select: 'schema', rootId })).types ?? [];
  const missing = types.filter((t) => !listed.some((l) => l.type === t && l.lifecycle === 'auto'));
  if (missing.length) throw new Error(`the server config did not load: ${missing.join(', ')} not listed`);
}

/** Creates the case's seeded items and notes; returns {ref: full id}, `root` included. */
export async function seed(base, c, rootId) {
  const ids = { root: rootId };
  const fill = (t) => t.replace(/\{id:([a-z]+)\}/g, (_, ref) => ids[ref].slice(0, 8));
  for (const s of c.seeds || []) {
    const op = { op: 'create', title: s.title, type: s.type, parentId: ids[s.parent ?? 'root'] };
    for (const k of ['rank', 'summary', 'priority']) if (s[k] !== undefined) op[k] = s[k];
    ids[s.ref] = (await write(base, 'items_write', op)).id;
    for (const n of s.notes || []) {
      await write(base, 'notes_write', { op: 'upsert', itemId: ids[s.ref], key: n.key, role: n.role, body: fill(n.body) });
    }
  }
  return ids;
}

/** Everything the graders read: items under the root with their schema and notes, edges, plans and decisions. */
async function readBack(base, rootId) {
  const listed = await read(base, 'items_read', { select: 'list', ancestorId: rootId, limit: 200 });
  const items = [];
  const edges = new Map();
  for (const row of listed.items.filter((i) => !rootId.startsWith(i.id))) {
    const item = await read(base, 'items_read', { select: 'get', itemId: row.id });
    const context = await read(base, 'items_read', { select: 'context', itemId: row.id });
    const notes = [];
    for (const n of (await read(base, 'notes_read', { select: 'list', itemId: row.id })).items) {
      notes.push({ key: n.key, body: (await read(base, 'notes_read', { select: 'get', itemId: row.id, key: n.key })).body });
    }
    for (const e of (await read(base, 'deps_read', { select: 'list', item: row.id })).items) edges.set(e.id, { from: e.from, to: e.to, type: e.type });
    items.push({ ...item, id: row.id, parentId: item.parentId ?? row.parentId, schema: context.schema ?? [], notes });
  }
  const plans = (await read(base, 'docs_read', { select: 'list', rootId, kind: 'plan' })).items;
  const decisions = (await read(base, 'decisions_read', { select: 'list', rootId })).items ?? [];
  return { items, edges: [...edges.values()], plans, decisions };
}

/** The key of the note the served schema of the adopting item's type marks `purpose: goal`, or null. */
async function goalKey(base, rootId, state) {
  const adopters = new Set(state.plans.map((p) => String(p.adoptedBy ?? '').slice(0, 8)));
  const top = state.items.find((i) => adopters.has(String(i.id).slice(0, 8)));
  if (!top) return null;
  const schema = await read(base, 'items_read', { select: 'schema', rootId, type: top.type });
  return (schema.notes || []).find((n) => n.purpose === 'goal')?.key ?? null;
}

async function runOnce(a, c, model) {
  const box = mkdtempSync(join(tmpdir(), 'to-eval-shape-'));
  owned.dirs.push(box);
  const dirs = { work: join(box, 'work'), home: join(box, 'home'), tmp: join(box, 'tmp') };
  for (const d of [...Object.values(dirs), join(dirs.work, '.taskorchestrator')]) mkdirSync(d, { recursive: true });
  try {
    const base = await startServer(a.image, serverMount(c, box));
    const root = await write(base, 'items_write', { op: 'create', type: 'project', title: `eval ${c.id}` });
    const config = projectConfig(root.id, c.template, c.rename);
    if (c.template) await write(base, 'config', { op: 'push', rootId: root.id, configYaml: config });
    if (c.serverTypes) await requireServerTypes(base, root.id, c.serverTypes);
    writeFileSync(join(dirs.work, '.taskorchestrator', 'config.yaml'), config);
    const ids = await seed(base, c, root.id);
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: { 'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp` } } }));
    const env = childEnv(dirs, base);
    const session = randomUUID();
    mkdirSync(TRANSCRIPTS, { recursive: true });
    const maxTurns = c.kind === 'trigger' ? 6 : MAX_TURNS;
    const turns = [];
    let loadedBefore = null;
    for (const [n, raw] of c.turns.entries()) {
      const prompt = raw.replace(/\{id:([a-z]+)\}/g, (_, ref) => ids[ref].slice(0, 8));
      if (prompt === '/compact') loadedBefore = loaded(turns.flat());
      const out = await claude(['-p', prompt, ...(n === 0 ? ['--session-id', session] : ['--resume', session]),
        '--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', 'project',
        '--model', model, '--effort', EFFORT, '--max-turns', String(maxTurns),
        '--allowedTools', 'mcp__mcp-task-orchestrator', 'Skill', 'Read',
        '--output-format', 'stream-json', '--verbose', '--include-hook-events'], { cwd: dirs.work, env });
      writeFileSync(join(TRANSCRIPTS, `${c.id}-${model}-${n}.jsonl`), out.stdout);
      const events = parseStream(out.stdout);
      const last = [...events].reverse().find((e) => e.type === 'result');
      const capped = c.kind === 'trigger' && last?.subtype === 'error_max_turns';
      if (out.timedOut || !last || (last.is_error && !capped)) {
        throw new Error(`turn ${n} failed: ${out.timedOut ? 'timeout' : (last?.subtype ?? out.stderr)}`);
      }
      turns.push(events);
    }
    const state = await readBack(base, root.id);
    const obs = {
      case: c, turns, seeded: Object.fromEntries(Object.entries(ids).filter(([ref]) => ref !== 'root')),
      goalKey: await goalKey(base, root.id, state),
      carried: c.turns.includes('/compact') ? carried(sessionFile(session)) : null,
      loadedBefore, ...state,
    };
    const models = [...new Set(turns.flat()
      .filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.model && e.message.model !== '<synthetic>')
      .map((e) => e.message.model))];
    return {
      results: grade(obs),
      models,
      loaded: loaded(turns.flat()),
      state: {
        items: state.items.map((i) => `${i.type}: ${i.title} (${i.role ?? 'free'})`),
        decisions: state.decisions.length,
        plans: state.plans.map((p) => p.slug),
      },
    };
  } finally {
    teardown();
  }
}

function record(a, c, model, out) {
  const sha = spawnSync('git', ['-C', HERE, 'rev-parse', '--short=9', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const failed = out.error ? '' : out.results.filter((r) => !r.ok).map((r) => `${r.id} (${r.detail})`).join('; ');
  const verdict = (out.error ? `error: ${out.error}` : failed ? `fail: ${failed}` : 'pass').replace(/[|\r\n]+/g, ' ').slice(0, 300);
  const shape = out.error ? '-' : out.loaded ? 'yes' : 'no';
  const row = [c.id, new Date().toISOString().slice(0, 10), sha, a.label, (out.models || []).join(', ') || model, EFFORT, verdict, shape];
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
        console.log(`  shape loaded: ${out.loaded}; ${JSON.stringify(out.state)}`);
      }
      if (out.error || out.results.some((r) => !r.ok)) failed += 1;
      if (a.record) record(a, c, model, out);
    }
  }
  console.log(`transcripts: ${TRANSCRIPTS}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
