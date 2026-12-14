#!/usr/bin/env node
// Claude Code adapter. Two uses, one script:
//   node adapter.mjs hook    reads a hook payload on stdin and answers allow, deny or block
//   node adapter.mjs apply   reads one op (or a list) on stdin, stamps git facts on it, applies it
//   node adapter.mjs enable  loads the project's config and prints how to use it (for the skill)
// Files live in <project>/.stage-kernel/: workflow.json (yours) and state.json (written here).
// A project without workflow.json is left alone.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

await import('./dist/stage-kernel.js');
const kernel = globalThis.StageKernel;

const KERNEL_DIR = '.stage-kernel';
const SELF = fileURLToPath(import.meta.url);
const CONVERTER = fileURLToPath(new URL('./tools/from-config.mjs', import.meta.url));
const MERGE_COMMAND = /\bgh\s+pr\s+merge\b/;

function git(root, args, env) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, ...env },
  }).trim();
}

// The revision is the tree hash of the working copy, so uncommitted edits make evidence stale and
// committing exactly what was tested does not. A throwaway copy of the index leaves the real one alone.
// Outside a git repository there are no facts; a git failure inside one throws.
export function gitFacts(cwd) {
  let top;
  try {
    top = git(cwd, ['rev-parse', '--show-toplevel']);
  } catch {
    return {};
  }
  const index = join(tmpdir(), `stage-kernel-${createHash('sha1').update(top).digest('hex')}-${process.pid}.idx`);
  try {
    const env = { GIT_INDEX_FILE: index };
    const real = resolve(top, git(top, ['rev-parse', '--git-path', 'index']));
    if (existsSync(real)) {
      copyFileSync(real, index); // only changed files get hashed again
      // Keep the index's own time: git rehashes a file only when it is not older than the index.
      const { atime, mtime } = statSync(real);
      utimesSync(index, atime, mtime);
    }
    git(top, ['add', '-A'], env);
    git(top, ['rm', '-r', '--cached', '-q', '--ignore-unmatch', KERNEL_DIR], env);
    const revision = git(top, ['write-tree'], env);
    let base = null;
    for (const ref of ['origin/HEAD', 'main', 'master', 'HEAD']) {
      try {
        base = git(top, ['merge-base', 'HEAD', ref]);
        break;
      } catch {
        // no such ref, or nothing committed yet
      }
    }
    const changed = base === null ? '' : git(top, ['diff', '--name-only', base, revision]);
    return { revision, changedFiles: changed ? changed.split('\n') : [] };
  } finally {
    rmSync(index, { force: true });
  }
}

// Splits a shell line into commands of words. Quotes group; nothing is expanded.
function commands(line) {
  const out = [[]];
  let word = null;
  let quote = null;
  const end = () => {
    if (word !== null) out.at(-1).push(word);
    word = null;
  };
  for (const c of line) {
    if (quote) {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (c === ' ' || c === '\t' || c === '\r') end();
    else if (';&|\n()'.includes(c)) {
      end();
      out.push([]);
    } else word = (word ?? '') + c;
  }
  end();
  return out.filter((words) => words.length > 0);
}

function quietGit(dir, args) {
  try {
    return git(dir, args);
  } catch {
    return null;
  }
}

function mainBranches(dir) {
  const head = quietGit(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return [...new Set([head?.replace(/^origin\//, ''), 'main', 'master'].filter(Boolean))];
}

const TAKES_VALUE = ['-m', '-F', '-s', '-X', '--message', '--file', '--strategy', '--strategy-option', '--into-name'];

// Every ref that a command line would merge into the main branch. A switch or cd earlier in the same
// line counts, because the hook runs before any of it has happened.
export function mergesIntoMain(cwd, line) {
  const found = [];
  let dir = cwd;
  const switched = new Map(); // folder -> branch this line has moved it to
  for (const words of commands(line)) {
    let i = 0;
    while (/^\w+=/.test(words[i] ?? '')) i++;
    if (words[i] === 'cd' && words[i + 1]) {
      dir = resolve(dir, words[i + 1]);
      continue;
    }
    if (!/(^|[\\/])git(\.exe)?$/.test(words[i] ?? '')) continue;
    let at = dir;
    for (i++; words[i]?.startsWith('-'); i++) {
      if (words[i] === '-C') at = resolve(at, words[++i] ?? '.');
      else if (words[i] === '-c') i++;
    }
    const [command, ...args] = words.slice(i);
    if (command === 'switch' || command === 'checkout') {
      const created = args.findIndex((a) => ['-c', '-C', '-b', '-B'].includes(a));
      const names = args.filter((a) => !a.startsWith('-'));
      if (created >= 0) switched.set(at, args[created + 1]);
      else if (names.length === 1 && !args.includes('--')) switched.set(at, names[0]);
    }
    if (command !== 'merge' || args.some((a) => ['--abort', '--continue', '--quit'].includes(a))) continue;
    const mains = mainBranches(at);
    const branch = switched.get(at) ?? quietGit(at, ['symbolic-ref', '--short', '-q', 'HEAD']);
    if (!mains.includes(branch)) continue;
    for (let n = 0; n < args.length; n++) {
      if (TAKES_VALUE.includes(args[n])) n++;
      else if (!args[n].startsWith('-') && !/^[<>]|^\d*>/.test(args[n])) {
        // Bringing main up to date with its own remote is not landing work.
        const own = mains.some((m) => args[n] === m || args[n].endsWith(`/${m}`)) || /^@\{u(pstream)?\}$/.test(args[n]);
        if (!own) found.push({ dir: at, ref: args[n], main: branch });
      }
    }
  }
  return found;
}

// A git merge is judged by the branch coming in, not by whatever is checked out where it runs.
function refFacts({ dir, ref, main }) {
  const revision = git(dir, ['rev-parse', '--verify', '-q', `${ref}^{tree}`]);
  const base = quietGit(dir, ['merge-base', main, ref]);
  const changed = base === null ? '' : git(dir, ['diff', '--name-only', base, ref]);
  return { revision, changedFiles: changed ? changed.split('\n') : [] };
}

// Links and drive-letter case are resolved, so one folder has one name when folders are compared.
function realDir(dir) {
  try {
    return realpathSync.native(dir);
  } catch {
    return resolve(dir);
  }
}

// A linked worktree's .git is a file naming its git folder, whose commondir names the shared one.
function mainCheckout(top) {
  try {
    const gitDir = resolve(top, /^gitdir: (.*)$/m.exec(readFileSync(join(top, '.git'), 'utf8'))[1].trim());
    const common = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
    return basename(common) === '.git' ? dirname(common) : null;
  } catch {
    return null; // .git is a folder, or a submodule's, which shares nothing
  }
}

// The folders that can hold cwd's project, nearest first: cwd up to its repository's root, then the main
// checkout of a linked worktree, then Claude Code's project folder. Outside a repository nothing above cwd
// counts. The home folder never does: what is there is the user's own, not a project's.
// Read from disk, not asked of git, because this runs on every hook call.
function projectFolders(cwd) {
  const start = realDir(cwd);
  let folders = [];
  let main = null;
  for (let dir = start; ; dir = dirname(dir)) {
    folders.push(dir);
    if (existsSync(join(dir, '.git'))) {
      main = mainCheckout(dir);
      break;
    }
    if (dirname(dir) === dir) {
      folders = [start];
      break;
    }
  }
  const home = realDir(homedir());
  return [...folders, main, process.env.CLAUDE_PROJECT_DIR]
    .filter(Boolean).map(realDir).filter((dir) => dir !== home);
}

function projectFolder(cwd, file) {
  return projectFolders(cwd).find((dir) => existsSync(join(dir, file))) ?? null;
}

// The project's folder with a workflow, so its subfolders and worktrees share one state.
export function kernelRoot(cwd) {
  return projectFolder(cwd, join(KERNEL_DIR, 'workflow.json'));
}

function paths(root) {
  const dir = join(root, KERNEL_DIR);
  return { definition: join(dir, 'workflow.json'), state: join(dir, 'state.json') };
}

function load(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

function applyOps(root, cwd, ops, facts = gitFacts(cwd)) {
  const p = paths(root);
  const stamped = ops.map((op) => ({ ...op, facts: { ...op.facts, ...facts } }));
  return kernel.applyToFile(load(p.definition), p.state, stamped);
}

// The units not abandoned, or null when the definition or state is refused. Hooks ask this first, because
// taking the facts from git writes objects into the repository.
function liveUnits(root) {
  const p = paths(root);
  const state = existsSync(p.state) ? load(p.state) : undefined;
  const status = kernel.apply(load(p.definition), state, { op: 'status' });
  return status.ok ? status.result.units.filter((u) => !u.abandoned) : null;
}

function describe(missing) {
  const units = [...new Set(missing.map((m) => m.unit))];
  return units.map((u) => `${u} still owes ${missing.filter((m) => m.unit === u).map((m) => `${m.stage}/${m.key} (${m.reason})`).join('; ')}`).join('. ');
}

function allSpecs(definition) {
  const stages = [
    ...Object.values(definition.workflows).flatMap((w) => w.stages),
    ...Object.values(definition.traits ?? {}).flatMap((t) => [
      ...Object.entries(t.stages ?? {}).map(([id, s]) => ({ id, ...s })),
      ...(t.addStages ?? []),
    ]),
  ];
  return stages.flatMap((s) => (s.evidence ?? []).map((e) => ({ ...e, stage: s.id })));
}

// The evidence item as it has to be sent, so nobody has to read the kernel to find its shape.
function exampleItem(spec) {
  const key = `"key":"${spec.key}"`;
  if (spec.kind === 'verdict') return `{${key},"outcome":"pass","text":"..."} (or "outcome":"fail","findings":["..."])`;
  if (spec.kind === 'approval') return 'the user\'s own to give: ask them to reply "accept <unit>"; do not submit it';
  if (spec.kind === 'command') return `{${key},"command":"<what you ran>","exitCode":0}`;
  return `{${key},"text":"..."}`;
}

function howToSubmit(definition, unit, missing) {
  const specs = allSpecs(definition);
  const items = missing.map((m) => {
    const spec = specs.find((s) => s.stage === m.stage && s.key === m.key) ?? { key: m.key };
    return `  ${m.stage}/${m.key}${spec.owner ? ` (actor "${spec.owner}")` : ''}: ${exampleItem(spec)}`;
  });
  return [
    'Submit with:',
    `  echo '{"op":"submit","unit":"${unit}","actor":"<seat>","evidence":[<items>]}' | node "${SELF}" apply`,
    'Items:',
    ...items,
  ].join('\n');
}

// What a dispatched agent gets: it does not see the session-start text.
function subagentInstructions(root) {
  const p = paths(root);
  const definition = load(p.definition);
  const state = existsSync(p.state) ? load(p.state) : undefined;
  const status = kernel.apply(definition, state, { op: 'status' });
  if (!status.ok) return null;
  const unit = status.result.units.find((u) => u.unit === status.result.active && !u.complete && !u.abandoned);
  if (!unit) return null;
  // Agents are often dispatched once a stage has passed and before the next is entered, so show what is owed next.
  const stage = unit.stages.find((s) => s.id === unit.next);
  return [
    `Stage kernel is on for this project. The active unit is ${unit.unit}, in stage ${unit.current}.`,
    'If your brief gives you a seat, submit that seat\'s evidence yourself, with "actor" set to the seat.',
    'Do not open or abandon units unless your brief says so.',
    `Owed next, in stage ${stage.id} (enter it first if it is not the current one):`,
    howToSubmit(definition, unit.unit, stage.missing),
  ].join('\n');
}

// The user's own channel for approvals: a message that is exactly "accept" or "accept <unit>".
function accept(root, cwd, prompt) {
  const said = /^\s*accept(?:\s+(\S+?))?[.!]?\s*$/i.exec(prompt);
  if (!said) return null;
  const p = paths(root);
  if (!existsSync(p.state)) return null;
  const definition = load(p.definition);
  const specs = allSpecs(definition);
  const status = kernel.apply(definition, load(p.state), { op: 'status' });
  if (!status.ok) return null;
  const waiting = status.result.units.filter((u) => !u.abandoned && !u.complete).map((u) => {
    const stage = u.stages.find((s) => s.id === u.next);
    const keys = stage.missing.filter((m) => specs.some((s) => s.stage === m.stage && s.key === m.key && s.kind === 'approval')).map((m) => m.key);
    return { unit: u.unit, stage: stage.id, keys };
  }).filter((w) => w.keys.length > 0);
  const named = said[1] ? waiting.filter((w) => w.unit === said[1]) : waiting;
  if (named.length !== 1) {
    return waiting.length ? `Stage kernel recorded no approval. Waiting on the user: ${waiting.map((w) => `"accept ${w.unit}"`).join(', ')}.` : null;
  }
  const [{ unit, stage, keys }] = named;
  const responses = applyOps(root, cwd, [
    { op: 'enter', unit, stage },
    { op: 'submit', unit, stage, actor: 'user', evidence: keys.map((key) => ({ key, text: prompt.trim() })) },
  ]);
  const failed = responses.find((r) => !r.ok);
  return failed ? `Stage kernel could not record the approval: ${failed.error.message}`
    : `Stage kernel recorded the user's approval of ${unit}: ${keys.join(', ')}.`;
}

function denyMerge(why) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Stage kernel: not ready to merge. ${why}`,
    },
  };
}

// Rebuilds workflow.json from the project's config.yaml. A hand-written workflow.json is left alone.
// Returns a warning to show, or null.
function loadFromConfig(cwd) {
  const project = projectFolder(cwd, join('.taskorchestrator', 'config.yaml'));
  if (project === null) return null;
  const target = paths(project).definition;
  if (existsSync(target) && !load(target).generatedFrom) return null;
  mkdirSync(dirname(target), { recursive: true });
  // The folder ignores itself, so nothing shows up in the project's git status.
  writeFileSync(join(dirname(target), '.gitignore'), '*\n');
  const next = `${target}.new`;
  try {
    execFileSync(process.execPath, [CONVERTER, project, next], { stdio: ['ignore', 'ignore', 'pipe'] });
    renameSync(next, target);
    const missing = load(target).missingSkills ?? [];
    return missing.length
      ? `Stage kernel: config.yaml names skills this project does not have, so they were left out: ${missing.join(', ')}.`
      : null;
  } catch (e) {
    const why = String(e.stderr || e.message).trim().slice(0, 500);
    return `Stage kernel could not read config.yaml (${why}).`;
  }
}

// What each type is for and what it will ask, so the choice is not made from a name.
function typeList(definition) {
  const lines = Object.entries(definition.workflows).map(([name, w]) => {
    const added = (w.traits ?? []).flatMap((t) => Object.entries(definition.traits?.[t]?.stages ?? {}).map(([id, s]) => ({ id, ...s })));
    const stages = [...w.stages, ...added];
    const asks = w.stages.map((stage) => {
      const keys = stages.filter((s) => s.id === stage.id).flatMap((s) => s.evidence ?? []).filter((e) => e.required !== false).map((e) => e.key);
      return keys.length ? `${stage.id}: ${keys.join(', ')}` : null;
    }).filter(Boolean);
    const skills = [...new Set(stages.flatMap((s) => s.enter?.skills ?? []).map((s) => s.split(':').pop()))];
    const purpose = w.description ?? (name === 'default' ? 'Fallback for work that no other type fits.' : null);
    return [`- ${name}:`, purpose, asks.length ? `Asks ${asks.join('; ')}.` : 'Asks nothing.',
      skills.length ? `Skills: ${skills.join(', ')}.` : 'No skills.'].filter(Boolean).join(' ');
  });
  // A type may have no reviewer of its own, so say which traits bring one.
  const reviewers = Object.entries(definition.traits ?? {})
    .filter(([, t]) => Object.values(t.stages ?? {}).some((s) => (s.evidence ?? []).some((e) => e.kind === 'verdict')))
    .map(([name, t]) => `- ${name}: ${t.appliesWhen ?? t.description ?? 'adds a review'}`);
  return [
    'Types. Choose by what each is for and how large the change is, not by name alone:',
    ...lines,
    ...(reviewers.length
      ? ['A change that is large or risky gets a review: if its type asks for no verdict, add one of these traits.', ...reviewers]
      : []),
  ];
}

function instructions(root) {
  const p = paths(root);
  const definition = load(p.definition);
  const state = existsSync(p.state) ? load(p.state) : undefined;
  const status = kernel.apply(definition, state, { op: 'status' });
  if (!status.ok) return `Stage kernel is off: ${status.error.message}`;
  const open = status.result.units.filter((u) => !u.complete && !u.abandoned);
  return [
    'Stage kernel is on for this project. It gates work in stages; you decide how to do the work.',
    ...typeList(definition),
    'Before changing code, open a unit of work, and do what each stage returns: load its skills with the Skill tool,',
    'follow its rules, and submit each checklist item. Nothing is gated until a unit is open.',
    'A seat (an item\'s "owner") is a role, not an agent. By default do every seat yourself, in this session:',
    'a small or low-risk change is built, tested and reviewed here. Dispatch an agent only when the size or risk',
    'of the change is worth what it costs, such as a fresh reviewer for something large or hard to undo.',
    'Add an optional trait only when its condition clearly holds for this change.',
    'Set "actor" to the seat you are acting as (an item\'s "owner").',
    'An approval item is the user\'s alone: ask them to reply "accept <unit>". You cannot submit it.',
    'If one session both built and reviewed, say so in the verdict text and in what you tell the user.',
    'Run one op (or a list) with:',
    `  echo '{"op":"enter","unit":"<name>","workflow":"<type>"}' | node "${SELF}" apply`,
    `For long text or text with quotes, write the JSON to ${KERNEL_DIR}/ops/<name>.json and use: node "<that script>" apply <file>.`,
    `Files under ${KERNEL_DIR}/ do not change the revision; a scratch file elsewhere in the project makes a verdict stale.`,
    'Submit: {"op":"submit","unit":"<name>","actor":"<seat>","evidence":[{"key":"<key>","text":"..."}]}.',
    'A verdict item also needs "outcome":"pass" or "fail", and a fail needs "findings":["..."].',
    'A dispatched agent is told how to submit, and submits its own seat\'s evidence; do not tell it not to.',
    'Other ops: {"op":"status"}, {"op":"abandon","unit":"<name>","reason":"..."}. Add traits with "traits":["<name>"].',
    open.length
      ? `Open units: ${open.map((u) => `${u.unit} (${u.workflow}, next ${u.next})`).join('; ')}.`
      : 'No units are open.',
  ].join('\n');
}

export function handleHook(input) {
  const cwd = input.cwd || process.cwd();
  if (input.hook_event_name === 'SessionStart') {
    const warning = loadFromConfig(cwd);
    const found = kernelRoot(cwd);
    return {
      ...(warning ? { systemMessage: warning } : {}),
      ...(found
        ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: [warning, instructions(found)].filter(Boolean).join('\n') } }
        : {}),
    };
  }
  const root = kernelRoot(cwd);
  if (root === null) return {};
  const event = input.hook_event_name;

  if (event === 'UserPromptSubmit') {
    const text = accept(root, cwd, input.prompt ?? '');
    return text ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } } : {};
  }

  if (event === 'SubagentStart') {
    const text = subagentInstructions(root);
    return text ? { hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: text } } : {};
  }

  if (event === 'PostToolUse' && input.tool_name === 'Skill' && typeof input.tool_input?.skill === 'string') {
    // Refused quietly with no active unit. It reads no facts, so none are taken.
    applyOps(root, cwd, [{ op: 'loaded', skills: [input.tool_input.skill] }], {});
    return {};
  }

  const line = input.tool_input?.command ?? '';
  if (event === 'PreToolUse' && /\bmerge\b/.test(line)) {
    try {
      // null stands for "the working copy here", which is what gh pr merge is judged by.
      const targets = [...(MERGE_COMMAND.test(line) ? [null] : []), ...mergesIntoMain(cwd, line)];
      for (const target of targets) {
        // A finished unit still vouches for the working copy, so only no unit at all makes its facts idle.
        const facts = target !== null ? refFacts(target) : liveUnits(root)?.length === 0 ? {} : gitFacts(cwd);
        const [response] = applyOps(root, cwd, [{ op: 'check', checkpoint: 'before-merge' }], facts);
        if (response.ok && response.result.allow) continue;
        return denyMerge(response.ok
          ? describe(response.result.missing)
          : response.error.message);
      }
      return {};
    } catch (e) {
      return denyMerge(`The check itself failed: ${e.message}`); // the merge gate fails closed
    }
  }

  if (event === 'Stop' || event === 'SubagentStop') {
    if (input.stop_hook_active) return {}; // blocked once already; never loop
    // A subagent owes only its own seat's items, named by the last part of its agent type.
    const owner = event === 'SubagentStop' ? input.agent_type?.split(':').pop() : undefined;
    // An agent type that is no seat cannot be told apart, so it is let go; the session's own stop still checks.
    const definition = load(paths(root).definition);
    if (event === 'SubagentStop' && !allSpecs(definition).some((s) => s.owner === owner)) return {};
    if (liveUnits(root)?.every((u) => u.complete)) return {}; // no unit open
    // A subagent answers for the unit in hand; the session's own stop answers for every unit.
    let check = { op: 'check', checkpoint: 'before-finish' };
    if (event === 'SubagentStop') {
      const state = existsSync(paths(root).state) ? load(paths(root).state) : undefined;
      if (!state?.active) return {};
      check = { op: 'check', checkpoint: 'before-handback', unit: state.active, owner };
    }
    const [response] = applyOps(root, cwd, [check]);
    if (!response.ok) return { systemMessage: `Stage kernel could not check: ${response.error.message}` };
    if (response.result.allow) return {};
    return {
      decision: 'block',
      reason: `Stage kernel: ${describe(response.result.missing)}.\n` +
        `${howToSubmit(definition, response.result.unit, response.result.missing.filter((m) => m.unit === response.result.unit))}\n` +
        'If something is waiting on the user, or you cannot do it, say so and finish; do not submit it in their place.',
    };
  }
  return {};
}

const mode = process.argv[2];
if (mode === 'enable') {
  const warning = loadFromConfig(process.cwd());
  const root = kernelRoot(process.cwd());
  const text = root ? instructions(root) : 'Stage kernel is off: this project has no .taskorchestrator/config.yaml or .stage-kernel/workflow.json.';
  process.stdout.write([warning, text].filter(Boolean).join('\n') + '\n');
}
if (mode === 'hook' || mode === 'apply') {
  try {
    const source = mode === 'apply' && process.argv[3] ? process.argv[3] : 0;
    const input = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
    if (mode === 'hook') {
      process.stdout.write(JSON.stringify(handleHook(input)));
    } else {
      const root = kernelRoot(process.cwd());
      if (root === null) throw new Error(`no ${KERNEL_DIR}/workflow.json in this project`);
      const list = Array.isArray(input);
      if ((list ? input : [input]).some((op) => op?.actor === 'user')) {
        throw new Error('actor "user" is not yours to use: ask the user to reply "accept <unit>"');
      }
      const out = applyOps(root, process.cwd(), list ? input : [input]).map(({ state: _state, ...rest }) => rest);
      process.stdout.write(JSON.stringify(list ? out : out[0], null, 2) + '\n');
      if (out.some((r) => !r.ok)) process.exitCode = 1;
    }
  } catch (e) {
    // A broken hook must not wedge the session, but it must not be silent either.
    process.stdout.write(mode === 'hook' ? JSON.stringify({ systemMessage: `Stage kernel hook failed: ${e.message}` }) : '');
    if (mode === 'apply') {
      process.stderr.write(`${e.message}\n`);
      process.exitCode = 2;
    }
  }
}
