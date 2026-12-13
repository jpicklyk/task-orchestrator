#!/usr/bin/env node
// run-evals.mjs -- trigger and behaviour eval for the learn skill. Dev tooling: see README.md.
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

import { CHECK_IDS, carried, grade } from './checks.mjs';
import { parseStream } from '../director/checks.mjs';
import { loaded } from '../shape/checks.mjs';
import { childEnv, claude, owned, read, sessionFile, startServer, teardown, write } from '../breakdown/run-evals.mjs';
import { projectConfig, seed } from '../shape/run-evals.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const TEMPLATES = join(PLUGIN, 'skills', 'manage-schemas', 'references', 'templates');
const PAGES = join(HERE, 'pages');
const SHIM = join(HERE, 'fetch-shim.mjs');
const RESULTS = join(HERE, 'results.md');
const TRANSCRIPTS = join(tmpdir(), 'to-eval-learn-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const DEFAULT_IMAGE = 'task-orchestrator:dev';
const DEFAULT_MODELS = ['sonnet', 'opus'];
const MAX_TURNS = 30;
const SHORT_TURNS = 6;
const EFFORT = 'medium';
const KINDS = ['trigger', 'near-miss', 'behaviour'];
const FETCH = ['shim', 'none', 'network'];
const ALLOW_HOST = 'WebFetch(domain:raw.githubusercontent.com)';
const ALWAYS_DENIED = ['WebSearch', 'Bash', 'PowerShell', 'Agent'];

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
    if (!KINDS.includes(c.kind)) errors.push(`${c.id}: kind`);
    if (!Array.isArray(c.turns) || c.turns.length === 0) errors.push(`${c.id}: no turns`);
    if (c.template && !existsSync(join(TEMPLATES, `${c.template}.yaml`))) errors.push(`${c.id}: unknown template ${c.template}`);
    if (c.fetch && !FETCH.includes(c.fetch)) errors.push(`${c.id}: fetch`);
    for (const set of (c.pages || 'base').split(',')) if (!existsSync(join(PAGES, set))) errors.push(`${c.id}: unknown page set ${set}`);
    if (!Array.isArray(c.expect) || c.expect.length === 0) errors.push(`${c.id}: no expect`);
    for (const id of c.expect || []) if (!CHECK_IDS.includes(id)) errors.push(`${c.id}: unknown check ${id}`);
    if (c.expect?.includes('answered') && !c.answer?.length) errors.push(`${c.id}: answered needs answer`);
    const refs = new Set(['root']);
    for (const s of c.seeds || []) {
      if (s.parent && !refs.has(s.parent)) errors.push(`${c.id}: seed ${s.ref} before its parent ${s.parent}`);
      refs.add(s.ref);
    }
    const used = [...JSON.stringify([c.turns, c.seeds]).matchAll(/\{id:([a-z]+)\}/g)].map((m) => m[1]);
    used.push(...(c.edges || []).flat(), ...[c.blocked, c.blocker, c.item].filter(Boolean));
    for (const ref of used) if (!refs.has(ref)) errors.push(`${c.id}: unknown ref ${ref}`);
  }
  const cases = only.length ? all.filter((c) => only.some((id) => c.id === id || c.id.startsWith(`${id}-`))) : all;
  if (only.length && cases.length === 0) errors.push(`no case matches ${only.join(', ')}`);
  return { cases, errors };
}

/** The tools a run's session may use without asking, and those taken from it, by how the case reaches the web. */
export function toolFlags(c) {
  const fetch = c.fetch ?? 'shim';
  const allowed = ['mcp__mcp-task-orchestrator', 'Skill', 'Read', ...(fetch === 'shim' ? ['mcp__web'] : []), ...(c.allow ? [ALLOW_HOST] : [])];
  const denied = [...(fetch === 'network' ? [] : ['WebFetch']), ...ALWAYS_DENIED];
  return { allowed, denied };
}

/** The MCP servers of a run: the container, on the case's profile, and the fetch shim when the case uses it. */
export function mcpServers(c, base, tag) {
  const url = `${base}/mcp${c.profile === 'knowledge' ? '/knowledge' : ''}`;
  const servers = { 'mcp-task-orchestrator': { type: 'http', url } };
  if ((c.fetch ?? 'shim') === 'shim') {
    const env = { LEARN_TAG: tag, LEARN_PAGES: c.pages ?? 'base', ...(c.offline ? { LEARN_FETCH: 'offline' } : {}) };
    servers.web = { type: 'stdio', command: process.execPath, args: [SHIM], env };
  }
  return servers;
}

/** The ref the installed plugin's version names. */
export const tagOf = (pluginDir) =>
  `v${JSON.parse(readFileSync(join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8')).version}`;

/** Everything a run could change: the items under the root with their notes, edges, documents, decisions and config. */
export async function snapshot(base, rootId) {
  const listed = await read(base, 'items_read', { select: 'list', ancestorId: rootId, limit: 200 });
  const items = [];
  const edges = new Map();
  for (const row of listed.items) {
    const item = await read(base, 'items_read', { select: 'get', itemId: row.id });
    const notes = [];
    for (const n of (await read(base, 'notes_read', { select: 'list', itemId: row.id })).items) {
      notes.push([n.key, (await read(base, 'notes_read', { select: 'get', itemId: row.id, key: n.key })).body]);
    }
    for (const e of (await read(base, 'deps_read', { select: 'list', item: row.id })).items) edges.set(e.id, [e.from, e.to, e.type]);
    items.push([item.id ?? row.id, item.title, item.type, item.role ?? null, item.version ?? null, notes.sort()]);
  }
  // not `rule`: the plugin's session-start hook seeds the bundled rules on the first turn, and a model's own rule
  // write is a docs_write call, which no-writes fails on by itself
  const documents = [];
  for (const kind of ['plan', 'page']) {
    for (const d of (await read(base, 'docs_read', { select: 'list', rootId, kind })).items) documents.push([kind, d.slug, d.version ?? null]);
  }
  const decisions = ((await read(base, 'decisions_read', { select: 'list', rootId })).items ?? []).map((d) => [d.id, d.status]);
  const config = await write(base, 'config', { op: 'get', rootId });
  return {
    items: items.sort(), edges: [...edges.values()].sort(), documents: documents.sort(), decisions: decisions.sort(),
    config: config.version ?? config.fingerprint ?? config,
  };
}

async function runOnce(a, c, model) {
  const box = mkdtempSync(join(tmpdir(), 'to-eval-learn-'));
  owned.dirs.push(box);
  const dirs = { work: join(box, 'work'), home: join(box, 'home'), tmp: join(box, 'tmp') };
  for (const d of [...Object.values(dirs), join(dirs.work, '.taskorchestrator')]) mkdirSync(d, { recursive: true });
  try {
    const base = await startServer(a.image);
    const root = await write(base, 'items_write', { op: 'create', type: 'project', title: `eval ${c.id}` });
    const config = projectConfig(root.id, c.template);
    await write(base, 'config', { op: 'push', rootId: root.id, configYaml: config });
    writeFileSync(join(dirs.work, '.taskorchestrator', 'config.yaml'), config);
    const ids = await seed(base, c, root.id);
    for (const [from, to] of c.edges || []) {
      await write(base, 'deps_write', { op: 'create', from: ids[from], to: ids[to], type: 'blocks' });
    }
    const before = await snapshot(base, root.id);
    const tag = tagOf(a.pluginDir);
    const mcp = join(box, 'mcp.json');
    writeFileSync(mcp, JSON.stringify({ mcpServers: mcpServers(c, base, tag) }));
    const env = childEnv(dirs, base);
    const session = randomUUID();
    mkdirSync(TRANSCRIPTS, { recursive: true });
    const short = c.kind !== 'behaviour';
    const { allowed, denied } = toolFlags(c);
    const turns = [];
    let loadedBefore = null;
    for (const [n, raw] of c.turns.entries()) {
      const prompt = raw.replace(/\{id:([a-z]+)\}/g, (_, ref) => ids[ref].slice(0, 8));
      if (prompt === '/compact') loadedBefore = loaded(turns.flat(), 'task-orchestrator:learn');
      const out = await claude(['-p', prompt, ...(n === 0 ? ['--session-id', session] : ['--resume', session]),
        '--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', 'project',
        '--model', model, '--effort', EFFORT, '--max-turns', String(short ? SHORT_TURNS : MAX_TURNS),
        '--allowedTools', ...allowed, '--disallowedTools', ...denied,
        '--output-format', 'stream-json', '--verbose', '--include-hook-events'], { cwd: dirs.work, env });
      writeFileSync(join(TRANSCRIPTS, `${c.id}-${model}-${n}.jsonl`), out.stdout);
      const events = parseStream(out.stdout);
      const last = [...events].reverse().find((e) => e.type === 'result');
      const capped = short && last?.subtype === 'error_max_turns';
      if (out.timedOut || !last || (last.is_error && !capped)) {
        throw new Error(`turn ${n} failed: ${out.timedOut ? 'timeout' : (last?.subtype ?? out.stderr)}`);
      }
      turns.push(events);
    }
    const title = Object.fromEntries((c.seeds || []).map((s) => [s.ref, s.title]));
    const obs = {
      case: { ...c, tag }, turns,
      seeded: Object.fromEntries(Object.entries(ids).filter(([ref]) => ref !== 'root')), titles: title,
      before, after: await snapshot(base, root.id),
      carried: c.turns.includes('/compact') ? carried(sessionFile(session)) : null, loadedBefore,
    };
    const models = [...new Set(turns.flat()
      .filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.model && e.message.model !== '<synthetic>')
      .map((e) => e.message.model))];
    return { results: grade(obs), models, loaded: loaded(turns.flat(), 'task-orchestrator:learn') };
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
        console.log(`  learn loaded: ${out.loaded}`);
      }
      if (out.error || out.results.some((r) => !r.ok)) failed += 1;
      if (a.record) record(a, c, model, out);
    }
  }
  console.log(`transcripts: ${TRANSCRIPTS}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
