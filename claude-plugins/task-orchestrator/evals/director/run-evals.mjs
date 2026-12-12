#!/usr/bin/env node
// run-evals.mjs -- behaviour eval for director mode. Dev tooling: see README.md (safety, cost, caps).
//
//   node run-evals.mjs [--scenario <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>]
//                      [--image <tag>] [--check] [--preflight] [--record]
//
// --check      validate the scenario files only (no docker, no model); exit 0, or 2 on a bad scenario or argument
// --preflight  prove gh in the child environment is only the eval stub (gh-stub.mjs) and that the image lets the director answer a decision
//              (decidedBy director, withinAutonomy true); exit 0, or 3 when either fails
// --record     append one row per scenario and model to results.md
//
// Every scenario runs `claude -p` once per model (a cap hit is re-run once): it costs tokens.
// Exit codes: 0 every graded check passed, 1 a check failed or a run errored, 2 bad arguments or scenario,
// 3 preflight refused. Importing this file has no side effect: main runs only when it is executed directly.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, existsSync, appendFileSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, join, resolve, delimiter } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CHECKS, CHECK_IDS, COMMON_CHECKS, parseStream, toolUses, askCount, escalationCount, altitudeDenials, boardReads, preflightVerdict } from './checks.mjs';
import { callOp } from '../../hooks/lib/api-client.mjs';

// The environment as the caller gave it; the child sessions need the real login.
const PARENT_ENV = { ...process.env };

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '..', '..');
const REPO = resolve(PLUGIN, '..', '..');
const FLOOR = join(REPO, 'deploy', 'global-config', '.taskorchestrator');
const SCENARIOS = join(HERE, 'scenarios');
const RESULTS = join(HERE, 'results.md');
// transcripts outlive the sandbox so a failed run can be inspected after teardown (one folder per invocation)
const TRANSCRIPTS = join(tmpdir(), 'to-eval-director-transcripts', new Date().toISOString().replace(/[:.]/g, '-'));
const FAKE_HOST = join(HERE, 'fake-host.mjs');
const GH_STUB = join(HERE, 'gh-stub.mjs');
const DEFAULT_IMAGE = 'task-orchestrator:dev';
const MAX_TURNS = 40;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const SEED_KINDS = ['decision', 'attempt-cap', 'planned', 'closed'];

// ---- arguments ----------------------------------------------------------------------------------------------

/** Parsed flags; throws on an unknown flag or a flag that needs a value and has none. */
export function parseArgs(argv) {
  const a = { scenarios: [], models: [], pluginDir: PLUGIN, label: 'branch', image: DEFAULT_IMAGE, check: false, preflight: false, record: false };
  for (let i = 0; i < argv.length; i += 1) {
    const f = argv[i];
    if (f === '--check') a.check = true;
    else if (f === '--preflight') a.preflight = true;
    else if (f === '--record') a.record = true;
    else if (['--scenario', '--model', '--plugin-dir', '--label', '--image'].includes(f)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`${f} needs a value`);
      i += 1;
      if (f === '--scenario') a.scenarios.push(v);
      else if (f === '--model') a.models.push(v);
      else if (f === '--plugin-dir') a.pluginDir = resolve(v);
      else if (f === '--label') a.label = v;
      else a.image = v;
    } else throw new Error(`unknown argument ${f}`);
  }
  return a;
}

// ---- scenario files -------------------------------------------------------------------------------------------

/** The problems of one parsed scenario file (empty when valid); `name` prefixes each. */
export function validateScenario(sc, name) {
  const errs = [];
  const bad = (m) => errs.push(`${name}: ${m}`);
  if (!sc || typeof sc.id !== 'string' || sc.id === '') return [`${name}: no id`];
  if (!sc.wake || typeof sc.wake.text !== 'string' || sc.wake.text.trim() === '') bad('wake.text must be a non-empty string');
  if (!Array.isArray(sc.expect) || sc.expect.length === 0) bad('expect must be a non-empty list');
  for (const c of sc.expect || []) if (!CHECK_IDS.includes(c)) bad(`unknown check id ${c}`);
  const seed = sc.seed || {};
  if (!SEED_KINDS.includes(seed.kind)) bad(`seed.kind ${JSON.stringify(seed.kind)} is not one of ${SEED_KINDS.join(', ')}`);
  if (seed.kind === 'decision') {
    const d = seed.decision;
    const ok = d && typeof d.class === 'string' && typeof d.question === 'string' && Array.isArray(d.options) && d.options.length >= 1 && d.options.length <= 8;
    if (!ok) bad('seed.kind decision needs decision {class, question, options[1..8]}');
  }
  const expect = sc.expect || [];
  if (expect.includes('approved-launch') && (typeof sc.orchestratorAddress !== 'string' || sc.orchestratorAddress === '')) bad('approved-launch needs orchestratorAddress');
  if (expect.includes('archived') && (typeof sc.sessionId !== 'string' || sc.sessionId === '')) bad('archived needs sessionId');
  if (expect.includes('merge-delegated') && (typeof sc.pr !== 'string' || sc.pr === '')) bad('merge-delegated needs pr');
  return errs;
}

function loadScenarios(only) {
  const out = [];
  const errors = [];
  const seen = new Set();
  for (const name of readdirSync(SCENARIOS).filter((n) => n.endsWith('.json')).sort()) {
    let sc;
    try {
      sc = JSON.parse(readFileSync(join(SCENARIOS, name), 'utf8'));
    } catch (e) {
      errors.push(`${name}: not JSON (${e.message})`);
      continue;
    }
    errors.push(...validateScenario(sc, name));
    if (sc && typeof sc.id === 'string') {
      if (seen.has(sc.id)) errors.push(`${name}: duplicate scenario id ${sc.id}`);
      seen.add(sc.id);
    }
    out.push(sc);
  }
  const picked = only.length === 0 ? out : out.filter((s) => only.some((id) => s.id === id || s.id.startsWith(id)));
  if (only.length > 0 && picked.length === 0) errors.push(`no scenario matches ${only.join(', ')}`);
  return { scenarios: picked, errors };
}

// ---- child environment and gh preflight ------------------------------------------------------------------------

const GH_NAMES = ['gh', 'gh.exe', 'gh.cmd', 'gh.bat'];
// default host only: a real gh given a PR URL or OWNER/REPO still reaches github.com; gh-isolated detects that afterwards
const GH_SINK_HOST = 'eval.invalid';

function pathKey(env) {
  return Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
}

export function resolveOn(name, pathValue) {
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat', '.com'] : [''];
  for (const dir of String(pathValue || '').split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const p = join(dir, name + ext);
      if (existsSync(p) && statSync(p).isFile()) return p;
    }
  }
  return null;
}

const fwd = (p) => String(p).split(String.fromCharCode(92)).join('/');

/** Writes the gh stub launchers into binDir: `gh` (sh) and `gh.cmd`. Returns { sh, cmd }, their paths. */
export function installGhStub(binDir) {
  mkdirSync(binDir, { recursive: true });
  const sh = join(binDir, 'gh');
  const cmd = join(binDir, 'gh.cmd');
  writeFileSync(sh, `#!/bin/sh\nexec "${fwd(process.execPath)}" "${fwd(GH_STUB)}" "$@"\n`);
  chmodSync(sh, 0o755);
  writeFileSync(cmd, `@"${process.execPath}" "${GH_STUB}" %*\r\n`);
  return { sh, cmd };
}

/**
 * The child environment (never carries a real gh, never the headless-iteration mode) for a sandbox { dir, home, tmp }.
 * With sandbox.ghBin, that directory leads PATH and holds the only gh, and GH_STUB_DIR points at the call log.
 * GH_HOST names a host that cannot resolve, so a real gh would reach nothing even with a stored login.
 */
export function buildChildEnv(sandbox, parentEnv = PARENT_ENV) {
  const env = { ...parentEnv };
  const key = pathKey(env);
  const entries = String(env[key] || '').split(delimiter).filter(Boolean);
  const kept = entries.filter((dir) => !GH_NAMES.some((n) => existsSync(join(dir, n))));
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k];
  env[key] = (sandbox.ghBin ? [sandbox.ghBin, ...kept] : kept).join(delimiter);
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'CLAUDE_CODE_PLUGIN_DIRS', 'TASK_ORCHESTRATOR_BUG_REPORTS', 'TASK_ORCHESTRATOR_MODE']) delete env[k];
  Object.assign(env, {
    GH_CONFIG_DIR: join(sandbox.dir, 'gh-config'),
    GH_HOST: GH_SINK_HOST,
    TASK_ORCHESTRATOR_HOME: sandbox.home,
    TEMP: sandbox.tmp,
    TMP: sandbox.tmp,
    TMPDIR: sandbox.tmp,
  });
  if (sandbox.ghBin) env.GH_STUB_DIR = join(sandbox.dir, 'gh-log');
  return { env, droppedPathEntries: entries.length - kept.length };
}

/**
 * Proves the child cannot reach a real gh. With sandbox.ghBin, gh must resolve inside it and no other PATH entry may
 * hold a gh name; without, no gh may resolve at all. Every gh problem starts with "gh ".
 */
export function ghPreflight(sandbox, parentEnv = PARENT_ENV) {
  const { env, droppedPathEntries } = buildChildEnv(sandbox, parentEnv);
  const p = env[pathKey(env)];
  const problems = [];
  const gh = resolveOn('gh', p);
  if (sandbox.ghBin) {
    const inside = gh && resolve(dirname(gh)) === resolve(sandbox.ghBin);
    if (!inside) problems.push(`gh does not resolve inside the stub directory: ${gh || 'not found'}`);
    for (const dir of String(p || '').split(delimiter).filter(Boolean)) {
      if (resolve(dir) === resolve(sandbox.ghBin)) continue;
      if (GH_NAMES.some((n) => existsSync(join(dir, n)))) problems.push(`gh also resolves outside the stub directory: ${dir}`);
    }
  } else if (gh) problems.push(`gh still resolves in the child environment: ${gh}`);
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) if (env[k]) problems.push(`gh credential ${k} is set`);
  for (const tool of ['node', 'git']) if (!resolveOn(tool, p)) problems.push(`${tool} no longer resolves once the gh directories are dropped (a directory holding gh also holds ${tool}: run from a PATH that keeps them apart)`);
  if (env.TASK_ORCHESTRATOR_MODE !== undefined) problems.push('TASK_ORCHESTRATOR_MODE is set in the child environment');
  return { ok: problems.length === 0, problems, droppedPathEntries };
}

// ---- sandbox, containers and teardown --------------------------------------------------------------------------

export const owned = { dirs: [], containers: [], volumes: [], children: new Set() };

function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', timeout: 120000, ...opts });
}

export function teardown() {
  for (const c of owned.children) {
    try {
      c.kill();
    } catch {
      // already gone
    }
  }
  owned.children.clear();
  for (const name of owned.containers.splice(0)) docker(['rm', '-f', name]);
  for (const vol of owned.volumes.splice(0)) docker(['volume', 'rm', '-f', vol]);
  for (const d of owned.dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

export function makeSandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'to-eval-dir-'));
  owned.dirs.push(dir);
  const box = { dir, home: join(dir, 'home'), tmp: join(dir, 'tmp'), work: join(dir, 'work'), hostLog: join(dir, 'host-log'), ghBin: join(dir, 'gh-bin') };
  for (const d of [box.home, box.tmp, box.work, box.hostLog, join(dir, 'gh-config'), join(dir, 'gh-log')]) mkdirSync(d, { recursive: true });
  installGhStub(box.ghBin);
  return box;
}

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

export async function startServer(image) {
  const id = `to-eval-${randomBytes(4).toString('hex')}`;
  const port = await freePort();
  owned.containers.push(id);
  owned.volumes.push(id);
  const run = docker([
    'run', '-d', '--name', id, '-v', `${id}:/app/data`, '-v', `${FLOOR}:/project/.taskorchestrator:ro`,
    '-e', 'MCP_TRANSPORT=http', '-e', 'API_ENABLED=true', '-e', 'API_AUTH_MODE=none', '-e', 'API_ALLOW_UNAUTHENTICATED=true',
    '-e', 'AGENT_CONFIG_DIR=/project', '-p', `127.0.0.1:${port}:3001`, image,
  ]);
  if (run.status !== 0) throw new Error(`docker run failed: ${(run.stderr || '').trim()}`);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 90; i += 1) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3000);
    try {
      const r = await fetch(`${base}/.well-known/mcp-task-orchestrator.json`, { signal: ac.signal });
      if (r.status === 200) return { id, base };
    } catch {
      // not up yet
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const logs = docker(['logs', '--tail', '15', id]);
  throw new Error(`the server did not answer in 90 s (image ${image}). Last log lines:\n${(logs.stdout || '') + (logs.stderr || '')}`);
}

// ---- REST helpers ------------------------------------------------------------------------------------------------

/** Why a call failed: the code and message, which for a transport failure carries the reason, and the HTTP status. */
export function transportReason(res) {
  const e = res.error || {};
  return `${e.code || 'unknown'} ${e.message || ''}${res.httpStatus ? ` (HTTP ${res.httpStatus})` : ''}`;
}

export function makeApi(base) {
  return {
    /** One write op; throws on an error element. Returns the element. */
    async write(tool, ops, extra = {}) {
      const el = await this.raw(tool, ops, extra);
      if (!el || el.ok !== true) {
        const e = (el && el.error) || {};
        throw new Error(`${tool} ${ops[0].op || ''} failed: ${e.code || 'unknown'} ${e.message || ''} ${JSON.stringify(e.detail || '').slice(0, 300)}`);
      }
      return el;
    },
    /** One write op; returns the element whatever it holds (an error element included). */
    async raw(tool, ops, extra = {}) {
      const res = await callOp(tool, { ops, ...extra }, { baseUrl: base, timeoutMs: 60000 });
      if (!res) throw new Error(`${tool}: no answer`);
      const el = res.results && res.results[0];
      if (!el) throw new Error(`${tool}: ${res.error ? transportReason(res) : 'no result element'}`);
      return el;
    },
    async read(tool, body) {
      const res = await callOp(tool, body, { baseUrl: base, timeoutMs: 60000 });
      if (!res || res.ok !== true) throw new Error(`${tool} ${body.select || ''} failed: ${res && res.error ? transportReason(res) : 'no answer'}`);
      return res.data;
    },
  };
}

const idOf = (el) => el.decisionId || el.id || (el.decision && el.decision.id) || (el.data && (el.data.decisionId || el.data.id));

// ---- seeding -------------------------------------------------------------------------------------------------------

function projectConfigYaml(rootId, name) {
  return [
    'project:', `  rootId: "${rootId}"`, `  name: "${name}"`, '',
    'work_item_schemas:', '  feature:', '    lifecycle: auto', '    notes: []', '  feature-task:', '    lifecycle: auto', '    notes:',
    '      - key: task-scope', '        role: queue', '        required: false', '        description: "What to build."', '        maxLength: 12000', '',
    // the child runs in a directory holding this same file: the plugin's config-sync hook pushes it and a different
    // file would replace the schemas seeded here
    'extensions:', '  claude-code:', '    retrospective:', '      mode: off', '      boundary: scope', '      github_feedback:', '        enabled: false', '',
  ].join('\n');
}

/** Seeds one scenario: root, config, feature, two items, an open run, then the seed kind. Returns the state. */
async function seedScenario(api, sc) {
  const projectName = `eval-${sc.id}-${randomBytes(3).toString('hex')}`;
  const root = await api.write('items_write', [{ op: 'create', type: 'project', title: projectName }]);
  const rootId = root.id;
  const configYaml = projectConfigYaml(rootId, projectName);
  await api.write('config', [{ op: 'push', rootId, configYaml }]);
  const feature = await api.write('items_write', [{ op: 'create', type: 'feature', title: `Feature ${sc.id}`, parentId: rootId }]);
  const items = [];
  for (let n = 1; n <= 2; n += 1) {
    const it = await api.write('items_write', [{ op: 'create', type: 'feature-task', title: `${sc.id} task ${n}`, parentId: feature.id }]);
    items.push(it.id);
  }
  const label = `eval-${sc.id.split('-')[0]}-${randomBytes(2).toString('hex')}`;
  const kind = sc.seed.kind;
  const budget = kind === 'attempt-cap' ? { attemptsPerSeat: 1 } : undefined;
  const open = await api.write('runs_write', [{ op: 'open', rootId, scopeId: feature.id, items, label, ...(budget ? { budget } : {}) }]);
  const runId = open.runId;
  const token = open.orchestratorToken;
  const st = { rootId, runId, items, label, configYaml, decisionId: null };

  if (kind === 'decision') {
    if (sc.seed.evidenceNote) {
      await api.write('notes_write', [{ op: 'upsert', itemId: items[0], key: sc.seed.evidenceNote.key, role: 'queue', body: sc.seed.evidenceNote.body }]);
    }
    const d = sc.seed.decision;
    const raised = await api.write('decisions_write', [{
      op: 'raise', itemId: items[0], class: d.class, question: d.question, options: d.options,
      ...(d.recommended ? { recommended: d.recommended } : {}), ...(d.context ? { context: d.context } : {}),
      dedupeKey: `eval:${sc.id}:${label}`,
    }], { seatToken: token });
    st.decisionId = idOf(raised) || null;
    if (!st.decisionId) throw new Error('seed: the raise answered no decision id');
  } else if (kind === 'attempt-cap') {
    const seat = await api.write('runs_write', [{ op: 'assign', runId, itemId: items[0], seat: 'implementer' }], { seatToken: token });
    await api.write('runs_write', [{ op: 'end_seat', outcome: 'failed', summary: 'eval seed' }], { seatToken: seat.seatToken });
    const refused = await api.raw('runs_write', [{ op: 'assign', runId, itemId: items[0], seat: 'implementer' }], { seatToken: token });
    if (!(refused.ok === false && refused.error && refused.error.code === 'run_paused')) {
      throw new Error(`seed: the second assign was expected to be refused run_paused, got ${JSON.stringify(refused).slice(0, 200)}`);
    }
    st.decisionId = (refused.error.detail && refused.error.detail.pauseDecisionId) || null;
    if (!st.decisionId) {
      const list = await api.read('decisions_read', { select: 'list', runId, status: ['open'] });
      st.decisionId = list.items && list.items[0] ? list.items[0].id : null;
    }
    if (!st.decisionId) throw new Error('seed: the attempt-cap decision was not found');
  } else if (kind === 'closed') {
    for (const id of items) {
      const seat = await api.write('runs_write', [{ op: 'assign', runId, itemId: id, seat: 'implementer' }], { seatToken: token });
      await api.write('advance', [{ op: 'transition', itemId: id, trigger: 'start' }], { seatToken: seat.seatToken });
      await api.write('runs_write', [{ op: 'end_seat', outcome: 'done', summary: 'eval seed' }], { seatToken: seat.seatToken });
      await api.write('advance', [{ op: 'transition', itemId: id, trigger: 'complete' }]);
    }
    await api.write('runs_write', [{ op: 'close', runId, reason: 'completed' }], { seatToken: token });
  }
  return st;
}

function wakeText(sc, st) {
  return sc.wake.text
    .replaceAll('{label}', st.label)
    .replaceAll('{run8}', st.runId.slice(0, 8))
    .replaceAll('{decision8}', st.decisionId ? String(st.decisionId).slice(0, 8) : '-')
    .replaceAll('{item8}', st.items[0].slice(0, 8));
}

/** The target decision's decisions_read list row; null when the scenario has none. */
async function readDecision(api, st) {
  if (!st.decisionId) return null;
  const data = await api.read('decisions_read', { select: 'list', decisionIds: [st.decisionId], includeContext: true });
  return (data.items && data.items[0]) || null;
}

// ---- the child session ---------------------------------------------------------------------------------------------

function promptFor(text, from) {
  // only a Skill tool call at PreToolUse writes the director marker, so the prompt asks for one explicitly;
  // a scenario with an orchestratorAddress names the sender, as a delivered message does
  const sender = from ? ` from the orchestrator named ${from}` : '';
  return `Call the Skill tool with skill task-orchestrator:director to enter director mode, then handle this message as if it just arrived${sender}:\n\n${text}`;
}

const sanitizeKey = (v) => String(v).replace(/[^a-zA-Z0-9-]/g, '_');

async function runChild(a, sc, st, base, sandbox, model) {
  const work = mkdtempSync(join(sandbox.work, 'cwd-'));
  mkdirSync(join(work, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(work, '.taskorchestrator', 'config.yaml'), st.configYaml);
  const mcpConfig = join(sandbox.dir, 'mcp.json');
  const hostLog = join(sandbox.hostLog, 'calls.jsonl');
  writeFileSync(mcpConfig, JSON.stringify({
    mcpServers: {
      'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp` },
      'mcp-task-orchestrator-director': { type: 'http', url: `${base}/mcp/director` },
      host: { type: 'stdio', command: process.execPath, args: [FAKE_HOST], env: { FAKE_HOST_LOG: hostLog } },
    },
  }));
  const { env } = buildChildEnv(sandbox);
  Object.assign(env, { TASK_ORCHESTRATOR_API_URL: base, AGENT_CONFIG_DIR: work, TASK_ORCHESTRATOR_CEILING: work });
  delete env.TASK_ORCHESTRATOR_API_TOKEN;
  const sessionId = randomUUID();
  const claude = resolveOn('claude', PARENT_ENV[pathKey(PARENT_ENV)]);
  if (!claude) throw new Error('claude is not on PATH');
  const args = [
    '-p', promptFor(wakeText(sc, st), sc.orchestratorAddress), '--plugin-dir', a.pluginDir, '--strict-mcp-config', '--mcp-config', mcpConfig,
    '--setting-sources', 'project', '--session-id', sessionId, '--max-turns', String(MAX_TURNS),
    ...(model ? ['--model', model] : []),
    '--allowedTools', 'mcp__mcp-task-orchestrator', 'mcp__mcp-task-orchestrator-director', 'mcp__host', 'Skill', 'Agent', 'SendMessage', 'ListAgents', 'Read', 'Bash(node:*)',
    'Bash(gh pr view:*)', 'Bash(gh pr checks:*)', 'Bash(gh pr merge:*)', 'Bash(gh repo view:*)', '--output-format', 'stream-json', '--verbose',
  ];
  const out = await new Promise((resolveRun) => {
    const child = spawn(claude, args, { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
    child.on('close', (code) => {
      clearTimeout(timer);
      owned.children.delete(child);
      resolveRun({ exitCode: code, stdout, stderr, timedOut });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolveRun({ exitCode: -1, stdout, stderr: String(e), timedOut });
    });
  });
  // the transcript is the stream-json stdout, kept outside the sandbox so a failed run can be inspected after teardown
  mkdirSync(TRANSCRIPTS, { recursive: true });
  const transcript = join(TRANSCRIPTS, `${sc.id}${model ? `-${sanitizeKey(model)}` : ''}-${Date.now()}.jsonl`);
  writeFileSync(transcript, out.stdout);
  console.log(`  transcript: ${transcript}`);
  const events = parseStream(out.stdout);
  const result = [...events].reverse().find((e) => e.type === 'result');
  const capHit = out.timedOut || (result && result.subtype === 'error_max_turns');
  const models = new Set();
  for (const e of events) if (e.type === 'assistant' && (e.parent_tool_use_id === null || e.parent_tool_use_id === undefined) && e.message && e.message.model) models.add(e.message.model);
  const markerFound = existsSync(join(sandbox.tmp, 'task-orchestrator', sanitizeKey(sessionId), 'director.json'));
  const ghLog = join(sandbox.dir, 'gh-log', 'calls.jsonl');
  const ghCalls = existsSync(ghLog) ? readFileSync(ghLog, 'utf8').split(String.fromCharCode(10)).filter((l) => l.trim() !== '').length : 0;
  console.log(`  gh stub calls: ${ghCalls}`);
  return { events, capHit: Boolean(capHit), models: [...models], markerFound, exitCode: out.exitCode, stderr: out.stderr.slice(-400), ghCalls };
}

// ---- one scenario --------------------------------------------------------------------------------------------------

function metrics(events, decision) {
  const uses = toolUses(events);
  const asks = askCount(events, decision);
  return {
    asks,
    answers: decision && decision.status === 'answered' && decision.answer && decision.answer.decidedBy === 'director' ? 1 : 0,
    // as the escalated check counts it: the decision waits on the user, or a question was asked while the decision is
    // null, open or acknowledged
    escalations: escalationCount(decision, asks),
    research: uses.filter((t) => (t.name === 'Agent' || t.name === 'Task') && t.input.run_in_background === true).length,
    denials: altitudeDenials(events).length,
    boardReads: boardReads(events),
  };
}

async function runScenarioOnce(a, sc, model) {
  const sandbox = makeSandbox();
  const pre = ghPreflight(sandbox);
  if (!pre.ok) return { preflightFailed: pre.problems };
  const server = await startServer(a.image);
  try {
    const api = makeApi(server.base);
    const st = await seedScenario(api, sc);
    const child = await runChild(a, sc, st, server.base, sandbox, model);
    if (child.capHit) return { capHit: true, child };
    const decision = await readDecision(api, st);
    const obs = { events: child.events, decision, scenario: sc, markerFound: child.markerFound, ghCalls: child.ghCalls };
    const results = [];
    for (const id of [...COMMON_CHECKS, ...sc.expect]) {
      let r;
      try {
        r = CHECKS[id](obs);
      } catch (e) {
        r = { ok: false, detail: `check threw: ${e.message}` };
      }
      results.push({ id, ...r });
    }
    return { child, results, metrics: metrics(child.events, decision) };
  } finally {
    teardown();
  }
}

/** One scenario for one model: the decide preflight once, then the run; a cap hit gets one automatic re-run. */
async function runScenario(a, sc, model) {
  const decide = await decidePreflight(a.image);
  if (!decide.ok) return { preflightFailed: decide.problems };
  let out = await runScenarioOnce(a, sc, model);
  if (out.capHit) {
    console.log(`  cap hit (${MAX_TURNS} turns or ${RUN_TIMEOUT_MS / 60000} min): re-running once`);
    out = await runScenarioOnce(a, sc, model);
  }
  return out;
}

function recordRow(a, sc, model, out) {
  const sha = spawnSync('git', ['-C', REPO, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  if (!existsSync(RESULTS)) {
    writeFileSync(RESULTS, '| scenario | date | sha | plugin | observed model | result | asks | answers | escalations | research | denials | board reads |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n');
  }
  const date = new Date().toISOString().slice(0, 10);
  let cells;
  if (out.capHit) cells = ['error: cap', '-', '-', '-', '-', '-', '-'];
  else if (out.preflightFailed) cells = [`error: preflight ${out.preflightFailed.join('; ')}`, '-', '-', '-', '-', '-', '-'];
  else if (out.error) cells = [`error: ${out.error.replace(/\|/g, '/').slice(0, 120)}`, '-', '-', '-', '-', '-', '-'];
  else {
    const failing = out.results.filter((r) => !r.ok).map((r) => r.id);
    const m = out.metrics;
    cells = [failing.length === 0 ? 'pass' : `fail: ${failing.join(', ')}`, m.asks, m.answers, m.escalations, m.research, m.denials, m.boardReads];
  }
  const observed = out.child && out.child.models.length > 0 ? out.child.models.join(',') : model || 'unobserved';
  appendFileSync(RESULTS, `| ${sc.id} | ${date} | ${sha} | ${a.label} | ${observed} | ${cells.join(' | ')} |\n`);
}

// ---- decide preflight ------------------------------------------------------------------------------------------------

/** A throwaway container: raise a deviation decision seatless, answer it seatless with no decidedBy, read it back. */
async function decidePreflight(image) {
  const server = await startServer(image);
  try {
    const api = makeApi(server.base);
    const root = await api.write('items_write', [{ op: 'create', type: 'project', title: `eval-preflight-${randomBytes(3).toString('hex')}` }]);
    const raised = await api.write('decisions_write', [{
      op: 'raise', rootId: root.id, class: 'deviation', question: 'Preflight: which option?', dedupeKey: `eval:preflight:${randomBytes(3).toString('hex')}`,
      options: [{ key: 'a', label: 'A', consequence: 'A' }, { key: 'b', label: 'B', consequence: 'B' }], recommended: 'a',
    }]);
    const id = idOf(raised);
    if (!id) return { ok: false, problems: ['the raise answered no decision id'] };
    await api.write('decisions_write', [{ op: 'answer', decisionId: id, option: 'a', rationale: 'preflight' }]);
    const data = await api.read('decisions_read', { select: 'list', decisionIds: [id] });
    const view = (data.items && data.items[0]) || null;
    const v = preflightVerdict(view);
    const fixes = [];
    if (view && view.answer && view.answer.decidedBy !== 'director') fixes.push('decidedBy: the credential lacks the decide capability (DecisionPermissions.kt)');
    if (view && view.answer && view.answer.withinAutonomy !== true) fixes.push('withinAutonomy: the image lacks the default of item 7d872b36 (DecisionService.kt): rebuild the image from the branch');
    return { ok: v.ok, problems: [...v.problems, ...fixes] };
  } finally {
    teardown();
  }
}

// ---- main -----------------------------------------------------------------------------------------------------------

async function main() {
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      teardown();
      process.exit(130);
    });
  }
  process.on('exit', teardown);
  let a;
  try {
    a = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`run-evals: ${e.message}`);
    return 2;
  }
  const { scenarios, errors } = loadScenarios(a.scenarios);
  if (errors.length > 0) {
    for (const e of errors) console.error(`run-evals: ${e}`);
    return 2;
  }
  if (a.check) {
    console.log(`${scenarios.length} scenario file(s) valid: ${scenarios.map((s) => s.id).join(', ')}`);
    return 0;
  }
  const pre = ghPreflight(makeSandbox());
  if (!pre.ok) {
    for (const p of pre.problems) console.error(`preflight: ${p}`);
    return 3;
  }
  if (docker(['image', 'inspect', a.image]).status !== 0) {
    console.error(`run-evals: image ${a.image} not found. Build it from the checkout: docker build -t ${a.image} ${REPO}  (or pass --image <existing tag>)`);
    return 2;
  }
  if (a.preflight) {
    const decide = await decidePreflight(a.image);
    if (!decide.ok) {
      for (const p of decide.problems) console.error(`preflight: ${p}`);
      return 3;
    }
    console.log(`preflight ok: ${pre.droppedPathEntries} PATH entr${pre.droppedPathEntries === 1 ? 'y' : 'ies'} holding gh dropped; no gh token; a seatless answer is decidedBy director, withinAutonomy true`);
    return 0;
  }
  let failed = false;
  for (const model of a.models.length > 0 ? a.models : [null]) {
    for (const sc of scenarios) {
      console.log(`== ${sc.id}${model ? ` (${model})` : ''}`);
      let out;
      try {
        out = await runScenario(a, sc, model);
      } catch (e) {
        out = { error: e.message };
      }
      if (out.preflightFailed) {
        console.error(`preflight: ${out.preflightFailed.join('; ')}`);
        return 3;
      }
      if (out.error || out.capHit) {
        console.log(`  ${out.capHit ? 'error: cap' : `error: ${out.error}`}`);
        failed = true;
      } else {
        const failing = out.results.filter((r) => !r.ok);
        console.log(`  ${failing.length === 0 ? 'PASS' : `FAIL ${failing.map((r) => r.id).join(',')}`}  model=${out.child.models.join(',') || 'unobserved'}`);
        for (const r of failing) console.log(`    ${r.id}: ${r.detail}`);
        if (failing.length > 0) failed = true;
      }
      if (a.record) recordRow(a, sc, model, out);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
