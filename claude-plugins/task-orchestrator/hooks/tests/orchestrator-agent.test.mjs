// Item 2f3c0002: the orchestrator agent type (scenarios S5-S8 and S10 of its test-plan; S1-S4 and S9 live in
// scripts/tests/coordinator-tiers.test.mjs). BLIND author: written from the frozen task-scope and test-plan notes
// and the supplied declarations; no implementation source (hooks, scripts, agent body) was opened.
// Oracles: task-scope AC1, AC4, AC6, D-b and D-i; O2 = the no-API block (item 4f146489 T20): the bundled
// protocol text under the ORCHESTRATOR RULES line, then the Run helper line. T18-T22 of that item live here:
// T18 warm cache, T19 miss path, T20 the retargeted S5, T21 the agent-file core, T22 the retargeted S8.
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isOrchestratorAgentType } from '../execution-mode.mjs';

const SUBAGENT_HOOK = fileURLToPath(new URL('../subagent-start.mjs', import.meta.url));
const RULES_HOOK = fileURLToPath(new URL('../orchestrator-rules.mjs', import.meta.url));
const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const AGENT_MD = join(PLUGIN, 'agents', 'orchestrator.md');
const PROTOCOL_MD = join(PLUGIN, 'bundled-rules', 'protocol.orchestrator.md');
const OWN = 'protocol.orchestrator';
const ROOT = '11111111-1111-1111-1111-111111111111';
const CONFIG = `project:\n  rootId: ${ROOT}\n  name: "Bound"\n`;

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const lf = (t) => t.split('\r\n').join('\n');
const PROTOCOL_BODY = lf(readFileSync(PROTOCOL_MD, 'utf8'));
const HEAD = "ORCHESTRATOR RULES: as this session's orchestrator, follow the rule text below, in this order: ";
const NOT_READ =
  " The root's orchestrator binding was not read (no REST API, no answer, or a server without orchestratorBinding): only the protocol key is named, no project rule.";
// O2 written out: with no REST API the block is the bundled protocol text under its line 1, and the binding was not read.
const O2 = `${HEAD}${OWN} (bundled ${sha(PROTOCOL_BODY).slice(0, 8)}).${NOT_READ}`;

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), `oa-${p}-`));
  tracked.push(d);
  return d;
};
function project(config = CONFIG) {
  const d = tmp('proj');
  mkdirSync(join(d, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(d, '.taskorchestrator', 'config.yaml'), config, 'utf8');
  return d;
}
const PROJECT = project();

function baseEnv(extra = {}) {
  const env = { ...process.env, TASK_ORCHESTRATOR_HOME: tmp('home'), ...extra };
  for (const k of ['AGENT_CONFIG_DIR', 'TASK_ORCHESTRATOR_MODE', 'TASK_ORCHESTRATOR_API_URL', 'TASK_ORCHESTRATOR_API_TOKEN']) {
    if (!(k in extra)) delete env[k];
  }
  return env;
}
function spawnSub(inputText, { cwd = PROJECT, env = {} } = {}) {
  return spawnSync(process.execPath, [SUBAGENT_HOOK], { input: inputText, env: baseEnv(env), cwd, encoding: 'utf-8' });
}
const run = (agentType, opts = {}) => spawnSub(JSON.stringify({ session_id: 's-orch', agent_id: 'a1', agent_type: agentType }), opts);
function contextOf(res) {
  assert.equal(res.status, 0, `hook exited non-zero: ${res.stderr}`);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SubagentStart');
  return out.hookSpecificOutput.additionalContext;
}

// ---- D-i: the agent-type predicate ----------------------------------------------------------------------------

test('D-i: isOrchestratorAgentType is true for the bare and any plugin-qualified orchestrator type', () => {
  for (const t of ['orchestrator', 'task-orchestrator:orchestrator', 'other:orchestrator', 'a:b:orchestrator']) {
    assert.equal(isOrchestratorAgentType(t), true, t);
  }
});

test('D-i probe: case, suffix, prefix, whitespace, empty, absent and non-string types are all false', () => {
  for (const t of ['Orchestrator', 'ORCHESTRATOR', 'task-orchestrator:Orchestrator', 'orchestrator-helper', 'task-orchestrator:orchestrator-helper',
    'myorchestrator', 'x-orchestrator', 'task-orchestrator', 'orchestrator ', ' orchestrator', 'orchestrator\n', 'orchestrator:', ':', '', undefined, null, 5, {}]) {
    assert.equal(isOrchestratorAgentType(t), false, JSON.stringify(t));
  }
});

// ---- S5 (T20): the orchestrator type gets the rules block and the run helper path --------------------------------

const helperLineOf = (ctx) => ctx.split('\n').at(-1);
function assertHelperLine(line, label) {
  assert.ok(line.startsWith('Run helper: '), `${label}: last line prefix`);
  const helper = line.slice('Run helper: '.length);
  assert.equal(helper.includes(String.fromCharCode(92)), false, 'forward slashes only');
  assert.ok(helper.endsWith('/scripts/run-planner.mjs'), helper);
  assert.ok(existsSync(helper), `the helper exists: ${helper}`);
  assert.equal(resolve(helper), resolve(PLUGIN, 'scripts', 'run-planner.mjs'), "it is this plugin's own helper");
}

test('S5 (T20): with no REST API the orchestrator type gets the O2 block, the bundled protocol text, then the Run helper line', () => {
  for (const agentType of ['task-orchestrator:orchestrator', 'orchestrator']) {
    const ctx = contextOf(run(agentType));
    const lines = ctx.split('\n');
    assert.equal(lines[0], O2, `${agentType}: line 1`);
    assert.equal(ctx, `${O2}\n\n${PROTOCOL_BODY.trimEnd()}\n${helperLineOf(ctx)}`, `${agentType}: block, then the helper line`);
    assertHelperLine(helperLineOf(ctx), agentType);
    assert.equal(ctx.includes('Agent-Owned-Phase Protocol'), false, `${agentType}: no phase-owner protocol`);
    assert.ok(ctx.length <= 9000, `${agentType}: length ${ctx.length}`);
  }
});

test('S5 probe replay: two spawns give byte-identical output', () => {
  assert.equal(run('task-orchestrator:orchestrator').stdout, run('task-orchestrator:orchestrator').stdout);
});

test('S5 probe UTF-8: the output is plain ASCII with no replacement character', () => {
  const out = run('task-orchestrator:orchestrator').stdout;
  assert.ok(out.length > 0, 'control: there is output');
  assert.match(out, /^[\x00-\x7f]*$/);
});

test('S5 probe CRLF: a config.yaml with CRLF line endings gives the same block', () => {
  const crlf = project(CONFIG.split('\n').join('\r\n'));
  const ctx = contextOf(run('task-orchestrator:orchestrator', { cwd: crlf }));
  assert.equal(ctx.includes('\r'), false);
  assert.equal(ctx.split('\n')[0], O2);
});

// ---- T18, T19: the SubagentStart hook reads the session cache, or takes the miss path ---------------------------------

const BODY_A = '# a\nA text\n';
function startServer() {
  const hits = [];
  const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      hits.push(`${req.url} ${raw}`);
      const send = (o) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (req.url === '/api/v1/ops/items_read') {
        return send({ ok: true, data: { types: [], features: ['seats', 'orchestratorBinding'], orchestrator: { rules: ['a'] } } });
      }
      if (req.url === '/api/v1/ops/config') {
        const ops = JSON.parse(raw).ops ?? [];
        const results = ops.map((o) => {
          if (o.key === OWN) return { ok: true, key: OWN, rulesVersion: sha(PROTOCOL_BODY), body: PROTOCOL_BODY };
          if (o.key === 'a') return { ok: true, key: 'a', rulesVersion: sha(BODY_A), body: BODY_A };
          if (o.key) return { ok: false, error: { code: 'not_found', kind: 'permanent', message: o.key } };
          return { ok: true, rules: [{ key: OWN }, { key: 'a' }] };
        });
        return send({ ok: true, data: { results } });
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
  return new Promise((done) => srv.listen(0, '127.0.0.1', () => done({ srv, hits, url: `http://127.0.0.1:${srv.address().port}` })));
}
const stopServer = (s) =>
  new Promise((done) => {
    s.srv.closeAllConnections?.();
    s.srv.close(() => done());
  });

// Runs a hook script asynchronously (the fake server lives in this process) with one shared temp dir for the markers.
function runAsync(script, cwd, { apiUrl, temp, input }) {
  const home = tmp('home');
  return new Promise((done) => {
    const child = spawn(process.execPath, [script], {
      env: {
        ...process.env,
        AGENT_CONFIG_DIR: cwd,
        HOME: home,
        USERPROFILE: home,
        CLAUDE_CONFIG_DIR: '',
        TASK_ORCHESTRATOR_HOME: home,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
        TASK_ORCHESTRATOR_API_URL: apiUrl,
        TASK_ORCHESTRATOR_SETUP_HINT: '',
        TASK_ORCHESTRATOR_MODE: '',
      },
      cwd,
    });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', () => done(out.trim() === '' ? '' : (JSON.parse(out).hookSpecificOutput?.additionalContext ?? '')));
    child.stdin.end(input);
  });
}
const START_INPUT = JSON.stringify({ session_id: 's-orch', source: 'startup' });
const SUB_INPUT = JSON.stringify({ session_id: 's-orch', agent_id: 'a1', agent_type: 'task-orchestrator:orchestrator' });

test('T18: a warm session cache gives the block plus the Run helper line with zero requests to the server', async () => {
  const s = await startServer();
  try {
    const dir = project();
    const temp = tmp('tmp');
    const first = await runAsync(RULES_HOOK, dir, { apiUrl: s.url, temp, input: START_INPUT });
    assert.ok(first.startsWith(HEAD), 'control: SessionStart wrote the block and the cache');
    s.hits.length = 0;
    const ctx = await runAsync(SUBAGENT_HOOK, dir, { apiUrl: s.url, temp, input: SUB_INPUT });
    assert.deepEqual(s.hits, [], 'no request at all');
    assert.equal(ctx.split('\n')[0], `${HEAD}${OWN} (served ${sha(PROTOCOL_BODY).slice(0, 8)}), a (served ${sha(BODY_A).slice(0, 8)}).`);
    assert.ok(ctx.includes(`\n\n${PROTOCOL_BODY.trimEnd()}\n\n${BODY_A.trimEnd()}\n`), 'both bodies, in order');
    assertHelperLine(helperLineOf(ctx), 'T18');
    assert.ok(ctx.length <= 9000);
  } finally {
    await stopServer(s);
  }
});

test('T19: an edited config.yaml takes the miss path: the binding read and the key list only, bundled copies, no body read', async () => {
  const s = await startServer();
  try {
    const dir = project();
    const temp = tmp('tmp');
    await runAsync(RULES_HOOK, dir, { apiUrl: s.url, temp, input: START_INPUT });
    writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), `${CONFIG}# edited mid-session\n`, 'utf8');
    s.hits.length = 0;
    const ctx = await runAsync(SUBAGENT_HOOK, dir, { apiUrl: s.url, temp, input: SUB_INPUT });
    const keyed = s.hits.filter((h) => /"key"/.test(h));
    assert.deepEqual(keyed, [], 'no config request names a key');
    assert.equal(s.hits.length, 2, `two reads: ${JSON.stringify(s.hits)}`);
    assert.ok(s.hits.some((h) => h.startsWith('/api/v1/ops/items_read ') && h.includes('"schema"')), 'the binding read');
    assert.ok(s.hits.some((h) => h.startsWith('/api/v1/ops/config ')), 'the served-key list');
    assert.equal(
      ctx.split('\n')[0],
      `${HEAD}${OWN} (bundled ${sha(PROTOCOL_BODY).slice(0, 8)}). Fetch each of these rule keys with config op "rules" (rootId ${ROOT}) and follow it, in this order: a.`,
    );
    assert.ok(ctx.includes(PROTOCOL_BODY.trimEnd()));
    assert.equal(ctx.includes('A text'), false, 'the project key has no body');
    assertHelperLine(helperLineOf(ctx), 'T19');
  } finally {
    await stopServer(s);
  }
});

// ---- S6: every other input stays silent ------------------------------------------------------------------------

function assertSilent(res, label) {
  assert.equal(res.status, 0, `${label}: exit 0, stderr ${res.stderr}`);
  assert.equal(res.stdout, '', `${label}: empty stdout`);
}

test('S6: near-miss and wrong-case agent types get exit 0 and empty stdout, with a control that the exact type speaks on the same fixture', () => {
  assert.ok(run('task-orchestrator:orchestrator').stdout.length > 0, 'control');
  for (const t of ['task-orchestrator:orchestrator-helper', 'myorchestrator', 'Orchestrator']) {
    assertSilent(run(t), t);
  }
});

test('S6: the orchestrator type under headless iteration, with no config, and with no project.rootId is silent', () => {
  assertSilent(run('task-orchestrator:orchestrator', { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } }), 'headless iteration');
  assertSilent(run('task-orchestrator:orchestrator', { cwd: tmp('empty') }), 'no config');
  assertSilent(run('task-orchestrator:orchestrator', { cwd: project('project:\n  name: "No root"\n') }), 'no project.rootId');
});

test('S6 probe: workflow-subagent, absent type, invalid stdin and empty stdin are silent', () => {
  assertSilent(run('workflow-subagent'), 'workflow-subagent');
  assertSilent(run(undefined), 'absent type');
  assertSilent(spawnSub('{not valid json'), 'invalid json');
  assertSilent(spawnSub(''), 'empty stdin');
});

// ---- S7: the phase owners keep the protocol and get none of the orchestrator text --------------------------------

test('S7: implementer and reviewer keep the protocol and get no orchestrator line and no Run helper', () => {
  for (const t of ['task-orchestrator:implementer', 'implementer', 'task-orchestrator:reviewer', 'reviewer']) {
    const ctx = contextOf(run(t));
    assert.ok(ctx.includes('Agent-Owned-Phase Protocol'), `${t}: protocol kept`);
    assert.equal(ctx.includes('ORCHESTRATOR RULES:'), false, `${t}: no rules line`);
    assert.equal(ctx.includes('Run helper:'), false, `${t}: no run helper`);
  }
});

// ---- S8: the agent definition ------------------------------------------------------------------------------------

function parts() {
  const text = readFileSync(AGENT_MD, 'utf8').split('\r').join('');
  assert.ok(text.startsWith('---\n'), 'frontmatter opens the file');
  const end = text.indexOf('\n---', 4);
  assert.ok(end > 0, 'frontmatter closes');
  return { front: text.slice(4, end), body: text.slice(end + 4) };
}

test('S8: frontmatter names the orchestrator, describes it, inherits the model and has no tools, effort or skills key', () => {
  const { front } = parts();
  const keys = front.split('\n').filter((l) => /^[A-Za-z_-]+\s*:/.test(l)).map((l) => l.split(':')[0].trim());
  assert.ok(keys.includes('name') && keys.includes('description') && keys.includes('model'), keys.join(','));
  assert.match(front, /^name:\s*orchestrator\s*$/m);
  assert.match(front, /^model:\s*inherit\s*$/m);
  assert.match(front, /^description:\s*\S/m);
  for (const banned of ['tools', 'effort', 'skills', 'allowed-tools', 'disallowedTools']) {
    assert.equal(keys.includes(banned), false, `no ${banned} key`);
  }
});

test('S8: the body points at the rules, the skills, the helper, the step loop, batch carrying and the Code Mode step loop', () => {
  const { body } = parts();
  for (const needle of ['ORCHESTRATOR RULES', 'ORCHESTRATOR SKILLS', 'bundled-rules/protocol.orchestrator.md', 'Run helper', 'step --start',
    'Carrying out a batch', 'background-agent', 'coordinatorLabel', 'references/code-mode.md']) {
    assert.ok(body.includes(needle), needle);
  }
});

// The `## Core rules` section: from its heading to the next heading or the end of the body.
function coreSection(body) {
  const at = body.indexOf('\n## Core rules');
  assert.ok(at >= 0, 'the body has a ## Core rules section');
  const rest = body.slice(at + 1);
  const next = rest.slice(3).search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next + 3);
}
const numbered = (text) => text.split('\n').filter((l) => /^\d+\. /.test(l));

test('T21: ## Core rules holds one numbered line per numbered rule of bundled-rules/protocol.orchestrator.md', () => {
  const rules = numbered(PROTOCOL_BODY.slice(0, PROTOCOL_BODY.indexOf('\n## claude:')));
  assert.ok(rules.length >= 6, `control: the rule has its numbered rules (${rules.length})`);
  const core = numbered(coreSection(parts().body));
  assert.equal(core.length, rules.length, 'one core line per rule');
  assert.ok(coreSection(parts().body).split(/\s+/).join(' ').includes('including a permission prompt the user must approve'), 'rule 6 mirrors the current wording');
  assert.ok(coreSection(parts().body).length <= 1400, 'the core stays short');
});

test('S8 (T22): the body holds no must-do that protocol.orchestrator owns, outside the ## Core rules section', () => {
  const { body } = parts();
  const core = coreSection(body);
  const outside = body.replace(core, '');
  assert.ok(outside.length < body.length, 'control: the core was cut out');
  for (const needle of ['AskUserQuestion', 'answer a decision', 'approved']) {
    assert.equal(outside.includes(needle), false, needle);
  }
});

test('S8 probe: the whole agent file is plain ASCII punctuation, has no standalone-word "actor" and no model or effort literal', () => {
  const text = readFileSync(AGENT_MD, 'utf8');
  assert.match(text, /^[\x00-\x7f]*$/, 'no cp1252 or other non-ASCII punctuation');
  assert.equal(/\bactor\b/i.test(text), false);
  assert.equal(/\b(opus|sonnet|haiku)\b/i.test(text), false, 'no literal model name');
  assert.equal(/\beffort\b\s*:/i.test(text), false, 'no effort key');
});

// ---- S10: the docs name the agent type -----------------------------------------------------------------------------

const DOC = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
const AGENT_TYPE = 'task-orchestrator:orchestrator';
const T2B_LINE = 'Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.';

test('S10: both SKILL.md files carry the tier-2b line, and run-wave has no Tier 2b brief', () => {
  assert.ok(DOC('skills', 'director', 'SKILL.md').includes(T2B_LINE), 'director SKILL.md');
  const runWave = DOC('skills', 'run-wave', 'SKILL.md');
  assert.ok(runWave.includes(T2B_LINE), 'run-wave SKILL.md');
  assert.equal(runWave.includes('Tier 2b brief'), false);
});

test('S10: config-format.md, hooks/README.md and the plugin integration guide name the agent type', () => {
  assert.ok(DOC('skills', 'manage-schemas', 'references', 'config-format.md').includes(AGENT_TYPE), 'config-format.md');
  assert.ok(DOC('hooks', 'README.md').includes(AGENT_TYPE), 'hooks/README.md');
  const guide = readFileSync(join(PLUGIN, '..', '..', 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'), 'utf8');
  assert.ok(guide.includes(AGENT_TYPE), 'plugin-skills-hooks.md');
});
