#!/usr/bin/env node
// run-evals.mjs -- behaviour eval for the breakdown skill. Dev tooling: see README.md.
//
//   node run-evals.mjs [--scenario <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>]
//                      [--image <tag>] [--check] [--record]
//
// Each run starts its own server container, pushes one setup template to a fresh root, runs `claude -p` in a
// throwaway directory and grades the server state and the transcript (checks.mjs). It costs tokens.
// Exit codes: 0 every check passed, 1 a check failed or a run errored, 2 bad arguments or scenario.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, join, resolve, delimiter } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CHECK_IDS, grade, parseStream, skillCarried, skillLoaded } from './checks.mjs';
import { callOp } from '../../hooks/lib/api-client.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const TEMPLATES = join(PLUGIN, 'skills', 'manage-schemas', 'references', 'templates');
const SCENARIOS = join(HERE, 'scenarios');
const RESULTS = join(HERE, 'results.md');
const TRANSCRIPTS = join(tmpdir(), 'to-eval-breakdown-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const DEFAULT_IMAGE = 'task-orchestrator:dev';
const DEFAULT_MODELS = ['sonnet', 'opus'];
const MAX_TURNS = 30;
const RUN_TIMEOUT_MS = 8 * 60 * 1000;

export function parseArgs(argv) {
  const a = { scenarios: [], models: [], pluginDir: PLUGIN, label: 'branch', image: DEFAULT_IMAGE, check: false, record: false };
  for (let i = 0; i < argv.length; i += 1) {
    const f = argv[i];
    if (f === '--check') a.check = true;
    else if (f === '--record') a.record = true;
    else if (['--scenario', '--model', '--plugin-dir', '--label', '--image'].includes(f)) {
      const v = argv[(i += 1)];
      if (v === undefined || v.startsWith('--')) throw new Error(`${f} needs a value`);
      if (f === '--scenario') a.scenarios.push(v);
      else if (f === '--model') a.models.push(v);
      else if (f === '--plugin-dir') a.pluginDir = resolve(v);
      else if (f === '--label') a.label = v;
      else a.image = v;
    } else throw new Error(`unknown argument ${f}`);
  }
  return a;
}

export function loadScenarios(only) {
  const all = [];
  const errors = [];
  for (const name of readdirSync(SCENARIOS).filter((n) => n.endsWith('.json')).sort()) {
    let sc;
    try {
      sc = JSON.parse(readFileSync(join(SCENARIOS, name), 'utf8'));
    } catch (e) {
      errors.push(`${name}: not JSON (${e.message})`);
      continue;
    }
    for (const field of ['id', 'template', 'parentType', 'parentTitle', 'childType', 'prompt']) {
      if (typeof sc[field] !== 'string' || !sc[field]) errors.push(`${name}: no ${field}`);
    }
    if (sc.id !== name.replace(/\.json$/, '')) errors.push(`${name}: id differs from the file name`);
    if (!existsSync(join(TEMPLATES, `${sc.template}.yaml`))) errors.push(`${name}: unknown template ${sc.template}`);
    for (const id of sc.expect || []) if (!CHECK_IDS.includes(id)) errors.push(`${name}: unknown check ${id}`);
    if (!Array.isArray(sc.expect) || sc.expect.length === 0) errors.push(`${name}: no expect`);
    if (sc.compaction && typeof sc.firstPrompt !== 'string') errors.push(`${name}: compaction needs firstPrompt`);
    all.push(sc);
  }
  const scenarios = only.length ? all.filter((s) => only.some((id) => s.id.startsWith(id))) : all;
  if (only.length && scenarios.length === 0) errors.push(`no scenario matches ${only.join(', ')}`);
  return { scenarios, errors };
}

/** The config the run's directory holds: the setup template under this root. */
export function projectConfig(rootId, template) {
  const text = readFileSync(join(TEMPLATES, `${template}.yaml`), 'utf8').replace(/\r\n/g, '\n');
  if (/^project:/m.test(text)) throw new Error(`template ${template} already has a project block`);
  return `project:\n  rootId: "${rootId}"\n  name: "eval-${template}"\n\n${text}`;
}

export const declaredNoteKeys = (yaml) => [...new Set([...yaml.matchAll(/^\s*-\s+key:\s*([A-Za-z0-9._-]+)/gm)].map((m) => m[1]))];

// ---- server --------------------------------------------------------------------------------------------------------

export const owned = { dirs: [], containers: [], children: new Set() };
const docker = (args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 120000 });

export function teardown() {
  for (const c of owned.children) c.kill();
  owned.children.clear();
  for (const name of owned.containers.splice(0)) {
    docker(['rm', '-f', name]);
    docker(['volume', 'rm', '-f', name]);
  }
  for (const d of owned.dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

export const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

export async function startServer(image, dockerArgs = []) {
  const id = `to-eval-bd-${randomBytes(4).toString('hex')}`;
  const port = await freePort();
  owned.containers.push(id);
  const run = docker(['run', '-d', '--name', id, '-v', `${id}:/app/data`,
    '-e', 'MCP_TRANSPORT=http', '-e', 'API_ENABLED=true', '-e', 'API_AUTH_MODE=none', '-e', 'API_ALLOW_UNAUTHENTICATED=true',
    '-p', `127.0.0.1:${port}:3001`, ...dockerArgs, image]);
  if (run.status !== 0) throw new Error(`docker run failed: ${(run.stderr || '').trim()}`);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 90; i += 1) {
    try {
      const r = await fetch(`${base}/.well-known/mcp-task-orchestrator.json`, { signal: AbortSignal.timeout(3000) });
      if (r.status === 200) return base;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`the server did not answer in 90 s (image ${image})`);
}

export async function write(base, tool, op) {
  const res = await callOp(tool, { ops: [op] }, { baseUrl: base, timeoutMs: 60000 });
  const el = res?.results?.[0] ?? res?.data?.results?.[0];
  if (!el?.ok) throw new Error(`${tool} ${op.op} failed: ${JSON.stringify(el?.error ?? res?.error ?? null).slice(0, 300)}`);
  return el;
}

export async function read(base, tool, body) {
  const res = await callOp(tool, body, { baseUrl: base, timeoutMs: 60000 });
  if (!res?.ok) throw new Error(`${tool} ${body.select} failed: ${JSON.stringify(res?.error ?? null)}`);
  return res.data;
}

/** The items under the root, the edges between them and the keys of their notes. */
async function readBack(base, rootId) {
  const listed = await read(base, 'items_read', { select: 'list', ancestorId: rootId, limit: 200 });
  const items = listed.items.map((i) => ({ id: i.id, title: i.title, type: i.type, parentId: i.parentId }))
    .filter((i) => !rootId.startsWith(i.id));
  // answers may carry short ids: every id is compared on its first eight characters
  const short = (id) => String(id ?? '').slice(0, 8);
  const edges = new Map();
  const notes = [];
  for (const it of items) {
    const deps = await read(base, 'deps_read', { select: 'list', item: it.id });
    for (const e of deps.items) edges.set(e.id, { from: short(e.from), to: short(e.to), type: e.type });
    const list = await read(base, 'notes_read', { select: 'list', itemId: it.id });
    for (const n of list.items) {
      const note = { itemId: short(it.id), key: n.key };
      if (n.key === 'work-breakdown') note.body = (await read(base, 'notes_read', { select: 'get', itemId: it.id, key: n.key })).body;
      notes.push(note);
    }
  }
  return { items: items.map((i) => ({ ...i, id: short(i.id), parentId: short(i.parentId) })), edges: [...edges.values()], notes };
}

// ---- the child session ---------------------------------------------------------------------------------------------

function claudePath() {
  for (const dir of String(process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const ext of process.platform === 'win32' ? ['.exe', '.cmd'] : ['']) {
      if (existsSync(join(dir, `claude${ext}`))) return join(dir, `claude${ext}`);
    }
  }
  throw new Error('claude is not on PATH');
}

export function childEnv(dirs, base) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^TASK_ORCHESTRATOR_|^AGENT_CONFIG_DIR$|^CLAUDE_CODE_PLUGIN_DIRS$/.test(k)) delete env[k];
  return Object.assign(env, {
    TASK_ORCHESTRATOR_API_URL: base,
    AGENT_CONFIG_DIR: dirs.work,
    TASK_ORCHESTRATOR_CEILING: dirs.work,
    TASK_ORCHESTRATOR_HOME: dirs.home,
    TEMP: dirs.tmp,
    TMP: dirs.tmp,
    TMPDIR: dirs.tmp,
  });
}

export function claude(args, { cwd, env }) {
  return new Promise((done) => {
    const child = spawn(claudePath(), args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    owned.children.add(child);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, RUN_TIMEOUT_MS);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    const finish = () => {
      clearTimeout(timer);
      owned.children.delete(child);
      done({ stdout, stderr: stderr.slice(-400), timedOut });
    };
    child.on('close', finish);
    child.on('error', (e) => {
      stderr += String(e);
      finish();
    });
  });
}

// the host's own session file, which alone records what a compaction carried across
export function sessionFile(session) {
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
  for (const dir of readdirSync(projects)) {
    const file = join(projects, dir, `${session}.jsonl`);
    if (existsSync(file)) return readFileSync(file, 'utf8');
  }
  return '';
}

async function runOnce(a, sc, model) {
  const box = mkdtempSync(join(tmpdir(), 'to-eval-bd-'));
  owned.dirs.push(box);
  const dirs = { work: join(box, 'work'), home: join(box, 'home'), tmp: join(box, 'tmp') };
  for (const d of [...Object.values(dirs), join(dirs.work, '.taskorchestrator')]) mkdirSync(d, { recursive: true });
  try {
    const base = await startServer(a.image);
    const root = await write(base, 'items_write', { op: 'create', type: 'project', title: `eval ${sc.id}` });
    const config = projectConfig(root.id, sc.template);
    await write(base, 'config', { op: 'push', rootId: root.id, configYaml: config });
    writeFileSync(join(dirs.work, '.taskorchestrator', 'config.yaml'), config);
    const parent = await write(base, 'items_write', { op: 'create', type: sc.parentType, title: sc.parentTitle, parentId: root.id });
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: { 'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp` } } }));
    const fill = (t) => t.replaceAll('{parentId}', parent.id).replaceAll('{parentType}', sc.parentType);
    const env = childEnv(dirs, base);
    const session = randomUUID();
    mkdirSync(TRANSCRIPTS, { recursive: true });
    const turn = async (name, prompt, sessionArgs) => {
      const out = await claude(['-p', prompt, ...sessionArgs, '--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcp,
        '--setting-sources', 'project', '--model', model, '--max-turns', String(MAX_TURNS),
        '--allowedTools', 'mcp__mcp-task-orchestrator', 'Skill', 'Read',
        '--output-format', 'stream-json', '--verbose', '--include-hook-events'], { cwd: dirs.work, env });
      writeFileSync(join(TRANSCRIPTS, `${sc.id}-${model}-${name}.jsonl`), out.stdout);
      const events = parseStream(out.stdout);
      const last = [...events].reverse().find((e) => e.type === 'result');
      if (out.timedOut || !last || last.is_error) {
        throw new Error(`${name} turn failed: ${out.timedOut ? 'timeout' : (last?.subtype ?? out.stderr)}`);
      }
      return events;
    };
    let events = [];
    let before = null;
    if (sc.compaction) {
      before = await turn('first', fill(sc.firstPrompt), ['--session-id', session]);
      events = await turn('compact', '/compact', ['--resume', session]);
      const early = (await readBack(base, root.id)).items.filter((i) => parent.id.startsWith(i.parentId));
      if (early.length) throw new Error('items were created before the graded prompt');
    }
    events = [...events, ...(await turn('graded', fill(sc.prompt), sc.compaction ? ['--resume', session] : ['--session-id', session]))];
    const state = await readBack(base, root.id);
    const carried = sc.compaction ? skillCarried(sessionFile(session)) : null;
    const loadedBefore = before ? skillLoaded(before) : null;
    const obs = { scenario: sc, events, carried, loadedBefore, parentId: parent.id.slice(0, 8), declaredNoteKeys: declaredNoteKeys(config), ...state };
    const models = [...new Set(events.filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.model && e.message.model !== '<synthetic>').map((e) => e.message.model))];
    return {
      results: grade(obs),
      models,
      loaded: skillLoaded(events),
      loadedBefore,
      carried,
      children: state.items.filter((i) => i.parentId === obs.parentId).length,
      edges: state.edges.filter((e) => e.type === 'blocks').length,
      state: { items: state.items.map((i) => `${i.type}: ${i.title}`), notes: state.notes.map((n) => n.key) },
    };
  } finally {
    teardown();
  }
}

function record(a, sc, model, out) {
  const sha = spawnSync('git', ['-C', HERE, 'rev-parse', '--short=9', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const failed = out.error ? '' : out.results.filter((r) => !r.ok).map((r) => `${r.id} (${r.detail})`).join('; ');
  const verdict = (out.error ? `error: ${out.error}` : failed ? `fail: ${failed}` : 'pass').replace(/[|\r\n]+/g, ' ').slice(0, 300);
  const cells = out.error ? ['-', '-', '-'] : [out.loaded ? 'yes' : 'no', out.children, out.edges];
  appendFileSync(RESULTS, `| ${[sc.id, new Date().toISOString().slice(0, 10), sha, a.label, (out.models || []).join(', ') || model, verdict, ...cells].join(' | ')} |\n`);
}

async function main(argv) {
  let a;
  try {
    a = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  const { scenarios, errors } = loadScenarios(a.scenarios);
  if (errors.length) {
    console.error(errors.join('\n'));
    return 2;
  }
  if (a.check) {
    console.log(`${scenarios.length} scenarios valid`);
    return 0;
  }
  process.on('SIGINT', () => {
    teardown();
    process.exit(130);
  });
  let failed = 0;
  for (const model of a.models.length ? a.models : DEFAULT_MODELS) {
    for (const sc of scenarios) {
      console.log(`${sc.id} [${model}]`);
      let out;
      try {
        out = await runOnce(a, sc, model);
      } catch (e) {
        out = { error: e.message };
      }
      if (out.error) console.log(`  error: ${out.error}`);
      else {
        for (const r of out.results) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.id}: ${r.detail}`);
        const early = out.loadedBefore === null ? '' : ` (before compaction: ${out.loadedBefore})`;
        console.log(`  breakdown loaded: ${out.loaded}${early}; ${JSON.stringify(out.state)}`);
      }
      if (out.error || out.results.some((r) => !r.ok)) failed += 1;
      if (a.record) record(a, sc, model, out);
    }
  }
  console.log(`transcripts: ${TRANSCRIPTS}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
